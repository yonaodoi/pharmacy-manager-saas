import { unzipSync, zipSync } from 'fflate';
import type * as XLSX from 'xlsx';

export interface WorkbookDropdownList {
  key: string;
  label: string;
  values: string[];
  editable?: boolean;
  capacity?: number;
}

export interface WorkbookDropdownRule {
  sheetName: string;
  columnIndex: number;
  listKey: string;
  firstRow?: number;
  lastRow: number;
  allowCustom?: boolean;
}

export interface WorkbookDropdownPlacement {
  sheetName: string;
  startColumn: number;
  startRow?: number;
  layout?: 'horizontal' | 'vertical';
  title?: string;
  includeHeaderRow?: boolean;
}

export const VERTICAL_DROPDOWN_CHOICES_TITLE = 'DROPDOWN CHOICES — USE THESE LISTS FOR THE MARKED COLUMNS';

const xmlEscape = (value: string) => value
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&apos;');

function excelColumnLabel(index: number) {
  let column = index + 1;
  let label = '';
  while (column > 0) {
    const remainder = (column - 1) % 26;
    label = String.fromCharCode(65 + remainder) + label;
    column = Math.floor((column - 1) / 26);
  }
  return label;
}

function uniqueValues(values: string[]) {
  const seen = new Set<string>();
  return values.map((value) => String(value).trim()).filter((value) => {
    const key = value.toLocaleLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function addNamedRanges(workbookXml: string, names: Array<{ key: string; sheetName: string; column: number; firstRow: number; lastRow: number }>) {
  const definitions = names.map(({ key, sheetName, column, firstRow, lastRow }) => {
    const letter = excelColumnLabel(column);
    const quotedSheet = `'${sheetName.replace(/'/g, "''")}'`;
    return `<definedName name="PM_${xmlEscape(key)}">${xmlEscape(`${quotedSheet}!$${letter}$${firstRow}:$${letter}$${lastRow}`)}</definedName>`;
  }).join('');
  const existing = workbookXml.match(/<definedNames(?:\s[^>]*)?>[\s\S]*?<\/definedNames>/);
  if (existing) {
    let updated = existing[0];
    for (const { key } of names) {
      const escapedKey = `PM_${xmlEscape(key)}`.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      updated = updated.replace(new RegExp(`<definedName\\b(?=[^>]*\\bname="${escapedKey}")[^>]*>[\\s\\S]*?<\\/definedName>`, 'g'), '');
    }
    return workbookXml.replace(existing[0], updated.replace('</definedNames>', `${definitions}</definedNames>`));
  }
  const insertionMarkers = ['<calcPr', '<oleSize', '<customWorkbookViews', '<pivotCaches', '<smartTagPr', '<smartTagTypes', '<webPublishing', '<fileRecoveryPr', '<webPublishObjects', '<extLst', '</workbook>'];
  const insertAt = insertionMarkers.map((marker) => workbookXml.indexOf(marker)).filter((position) => position >= 0).sort((left, right) => left - right)[0];
  if (insertAt === undefined) throw new Error('The workbook definition could not be updated with dropdown options.');
  return `${workbookXml.slice(0, insertAt)}<definedNames>${definitions}</definedNames>${workbookXml.slice(insertAt)}`;
}

function addValidations(
  sheetXml: string,
  rules: Array<WorkbookDropdownRule & { definedName: string }>,
  optionsLocation: string,
) {
  if (!rules.length) return sheetXml;
  if (sheetXml.includes('<dataValidations')) throw new Error('The workbook already contains data validation rules.');
  const validations = rules.map((rule) => {
    const column = excelColumnLabel(rule.columnIndex);
    const firstRow = rule.firstRow ?? 2;
    const prompt = rule.allowCustom
      ? `Choose a listed option or type a different value for this row. You can also add shared choices in ${optionsLocation}.`
      : 'Choose one of the listed values. Only values accepted by Pharmacy Manager can be imported.';
    const error = rule.allowCustom
      ? 'This value is not in the list. Choose Yes to keep this row-specific value, or No to edit it.'
      : 'Choose one of the listed values accepted by Pharmacy Manager.';
    return `<dataValidation type="list" errorStyle="${rule.allowCustom ? 'warning' : 'stop'}" allowBlank="1" showDropDown="0" showInputMessage="1" showErrorMessage="1" promptTitle="Dropdown choice" prompt="${xmlEscape(prompt)}" errorTitle="Check this value" error="${xmlEscape(error)}" sqref="${column}${firstRow}:${column}${rule.lastRow}"><formula1>PM_${xmlEscape(rule.listKey)}</formula1></dataValidation>`;
  }).join('');
  const node = `<dataValidations count="${rules.length}">${validations}</dataValidations>`;
  const trailingElements = [
    '<hyperlinks', '<printOptions', '<pageMargins', '<pageSetup', '<headerFooter',
    '<rowBreaks', '<colBreaks', '<customProperties', '<cellWatches', '<ignoredErrors',
    '<smartTags', '<drawing', '<legacyDrawing', '<picture', '<oleObjects', '<controls',
    '<webPublishItems', '<tableParts', '<extLst', '</worksheet>',
  ];
  const insertAt = trailingElements
    .map((marker) => sheetXml.indexOf(marker))
    .filter((position) => position >= 0)
    .sort((left, right) => left - right)[0];
  if (insertAt === undefined) throw new Error('The worksheet XML has no insertion point for dropdown rules.');
  return `${sheetXml.slice(0, insertAt)}${node}${sheetXml.slice(insertAt)}`;
}

export function serializeWorkbookWithDropdowns(
  XLSX: typeof import('xlsx'),
  workbook: XLSX.WorkBook,
  lists: WorkbookDropdownList[],
  rules: WorkbookDropdownRule[],
  placement?: WorkbookDropdownPlacement,
) {
  if (!lists.length || !rules.length) throw new Error('At least one dropdown list and rule are required.');
  if (!placement && workbook.SheetNames.includes('Dropdown options')) throw new Error('The workbook already has a Dropdown options sheet.');
  if (placement && (!workbook.Sheets[placement.sheetName]
    || !Number.isInteger(placement.startColumn) || placement.startColumn < 0
    || placement.startColumn + lists.length > 16384
    || !Number.isInteger(placement.startRow ?? 0) || (placement.startRow ?? 0) < 0
    || (placement.layout != null && placement.layout !== 'horizontal' && placement.layout !== 'vertical'))) {
    throw new Error('The dropdown choices cannot be placed in the requested worksheet area.');
  }
  const listKeys = new Set<string>();
  for (const list of lists) {
    if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(list.key) || listKeys.has(list.key)) {
      throw new Error(`The dropdown list key "${list.key}" is invalid or duplicated.`);
    }
    listKeys.add(list.key);
  }
  for (const rule of rules) {
    if (!workbook.Sheets[rule.sheetName]) throw new Error(`The dropdown sheet "${rule.sheetName}" is missing.`);
    if (!Number.isInteger(rule.columnIndex) || rule.columnIndex < 0 || rule.columnIndex > 16383
      || !Number.isInteger(rule.lastRow) || rule.lastRow < (rule.firstRow ?? 2)
      || !listKeys.has(rule.listKey)) {
      throw new Error(`The dropdown rule for "${rule.sheetName}" is invalid.`);
    }
  }

  const normalizedLists = lists.map((list) => ({ ...list, values: uniqueValues(list.values) }));
  const optionsSheetName = placement?.sheetName || 'Dropdown options';
  const optionsStartRow = placement?.startRow ?? 0;
  const verticalLayout = placement?.layout === 'vertical';
  let optionsRows: unknown[][];
  let definitions: Array<{ key: string; sheetName: string; column: number; firstRow: number; lastRow: number }>;
  if (verticalLayout) {
    optionsRows = [[placement?.title || VERTICAL_DROPDOWN_CHOICES_TITLE]];
    definitions = normalizedLists.map((list) => {
      optionsRows.push([`${list.label} — ${list.editable ? 'editable; add choices in blank rows below' : 'fixed; do not edit'}`]);
      const firstValueOffset = optionsRows.length;
      const capacity = list.editable ? Math.max(100, list.values.length + 20) : Math.max(1, list.values.length);
      optionsRows.push(...Array.from({ length: capacity }, (_, index) => [list.values[index] || '']));
      optionsRows.push(['']);
      return {
        key: list.key,
        sheetName: optionsSheetName,
        column: placement?.startColumn || 0,
        firstRow: optionsStartRow + firstValueOffset + 1,
        lastRow: optionsStartRow + firstValueOffset + capacity,
      };
    });
  } else {
    const includeHeader = placement?.includeHeaderRow !== false;
    const optionRowCount = includeHeader
      ? Math.max(200, ...normalizedLists.map((list) => list.values.length + 100))
      : Math.max(1, ...normalizedLists.map((list) => Math.max(list.values.length, list.capacity || 0)));
    const valuesRows = Array.from({ length: optionRowCount }, (_, index) => normalizedLists.map((list) => list.values[index] || ''));
    optionsRows = includeHeader
      ? [normalizedLists.map((list) => `${list.label} — ${list.editable ? 'editable; add choices below' : 'fixed values'}`), ...valuesRows]
      : valuesRows;
    definitions = normalizedLists.map((list, column) => {
      const valueCount = Math.max(1, list.values.length, list.capacity || 0);
      return {
        key: list.key,
        sheetName: optionsSheetName,
        column: (placement?.startColumn || 0) + column,
        firstRow: optionsStartRow + (includeHeader ? 2 : 1),
        lastRow: optionsStartRow + (includeHeader ? valueCount + 1 : valueCount),
      };
    });
  }
  if (placement) {
    const optionsSheet = workbook.Sheets[placement.sheetName];
    XLSX.utils.sheet_add_aoa(optionsSheet, optionsRows, { origin: { r: optionsStartRow, c: placement.startColumn } });
    const columnWidths = optionsSheet['!cols'] || [];
    if (verticalLayout) columnWidths[placement.startColumn] = { wch: 42 };
    else normalizedLists.forEach((_, index) => {
      if (!columnWidths[placement.startColumn + index]) columnWidths[placement.startColumn + index] = { wch: 38 };
    });
    optionsSheet['!cols'] = columnWidths;
  } else {
    const optionsSheet = XLSX.utils.aoa_to_sheet(optionsRows);
    optionsSheet['!cols'] = normalizedLists.map(() => ({ wch: 38 }));
    XLSX.utils.book_append_sheet(workbook, optionsSheet, optionsSheetName);
    const hiddenBySheet = new Map((workbook.Workbook?.Sheets || []).map((sheet) => [sheet.name, sheet.Hidden || 0]));
    workbook.Workbook = {
      ...workbook.Workbook,
      Sheets: workbook.SheetNames.map((name) => ({ name, Hidden: hiddenBySheet.get(name) || 0 })),
    } as XLSX.WorkBook['Workbook'];
  }

  const raw = XLSX.write(workbook, { bookType: 'xlsx', type: 'array', compression: true });
  const files = unzipSync(raw instanceof Uint8Array ? raw : new Uint8Array(raw));
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  const workbookXml = files['xl/workbook.xml'];
  if (!workbookXml) throw new Error('The workbook archive is missing its workbook definition.');
  files['xl/workbook.xml'] = encoder.encode(addNamedRanges(decoder.decode(workbookXml), definitions));

  const rulesBySheet = new Map<string, Array<WorkbookDropdownRule & { definedName: string }>>();
  for (const rule of rules) {
    const sheetRules = rulesBySheet.get(rule.sheetName) || [];
    sheetRules.push({ ...rule, definedName: `PM_${rule.listKey}` });
    rulesBySheet.set(rule.sheetName, sheetRules);
  }
  for (const [sheetName, sheetRules] of rulesBySheet) {
    const sheetIndex = workbook.SheetNames.indexOf(sheetName);
    if (sheetIndex < 0) throw new Error(`The dropdown sheet "${sheetName}" is not in the workbook.`);
    const path = `xl/worksheets/sheet${sheetIndex + 1}.xml`;
    const content = files[path];
    if (!content) throw new Error(`The workbook archive is missing worksheet XML for "${sheetName}".`);
    const optionsLocation = placement?.layout === 'vertical'
      ? `the vertical Dropdown choices list below in the ${placement.sheetName} sheet`
      : placement
        ? `the Dropdown choices area in the ${placement.sheetName} sheet`
      : 'the Dropdown options sheet';
    files[path] = encoder.encode(addValidations(decoder.decode(content), sheetRules, optionsLocation));
  }
  return zipSync(files, { level: 9 });
}

export function downloadWorkbookWithDropdowns(
  XLSX: typeof import('xlsx'),
  workbook: XLSX.WorkBook,
  filename: string,
  lists: WorkbookDropdownList[],
  rules: WorkbookDropdownRule[],
  placement?: WorkbookDropdownPlacement,
) {
  const bytes = serializeWorkbookWithDropdowns(XLSX, workbook, lists, rules, placement);
  const blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
