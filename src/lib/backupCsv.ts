export type BackupCsvValueType = 'string' | 'number' | 'boolean' | 'json' | 'mixed';

export interface BackupCsvTableMetadata {
  table: string;
  file: string;
  columns: string[];
  types: BackupCsvValueType[];
  nulls: number[][];
  rows: number;
}

function valueType(value: unknown): BackupCsvValueType {
  if (value !== null && typeof value === 'object') return 'json';
  if (typeof value === 'number') return 'number';
  if (typeof value === 'boolean') return 'boolean';
  return 'string';
}

function csvField(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

export function serializeBackupCsvTable(table: string, records: Record<string, unknown>[]): { csv: string; metadata: BackupCsvTableMetadata } {
  if (!/^[a-z][a-z0-9_]*$/.test(table) || !records.length) throw new Error(`Invalid or empty backup table: ${table}`);
  const columns = ['id', ...[...new Set(records.flatMap((record) => Object.keys(record)))].filter((column) => column !== 'id')];
  const types = columns.map((column) => {
    const found = new Set(records.map((record) => record[column]).filter((value) => value !== null && value !== undefined).map(valueType));
    return found.size > 1 ? 'mixed' : [...found][0] || 'string';
  });
  const nulls: number[][] = [];
  const lines = [columns.map(csvField).join(',')];
  records.forEach((record) => {
    const nullColumns: number[] = [];
    const cells = columns.map((column, columnIndex) => {
      const value = record[column];
      if (value === null || value === undefined) { nullColumns.push(columnIndex); return ''; }
      const type = types[columnIndex];
      return type === 'json' || type === 'mixed' ? JSON.stringify(value) : String(value);
    });
    nulls.push(nullColumns);
    lines.push(cells.map(csvField).join(','));
  });
  return {
    csv: `\uFEFF${lines.join('\r\n')}\r\n`,
    metadata: { table, file: `${table}.csv`, columns, types, nulls, rows: records.length },
  };
}

function parseCsv(text: string): string[][] {
  const source = text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (quoted) {
      if (char === '"') {
        if (source[index + 1] === '"') { field += '"'; index += 1; }
        else quoted = false;
      } else field += char;
    } else if (char === '"' && field === '') quoted = true;
    else if (char === ',') { row.push(field); field = ''; }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[index + 1] === '\n') index += 1;
      row.push(field);
      field = '';
      if (row.some((value) => value !== '') || index < source.length - 1) rows.push(row);
      row = [];
    } else field += char;
  }
  if (quoted) throw new Error('The CSV file has an unterminated quoted field.');
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}

export function parseBackupCsvTable(text: string, metadata: BackupCsvTableMetadata): Record<string, unknown>[] {
  if (!/^[a-z][a-z0-9_]*$/.test(metadata.table) || metadata.file !== `${metadata.table}.csv`
    || !Array.isArray(metadata.columns) || !metadata.columns.length
    || metadata.columns[0] !== 'id' || new Set(metadata.columns).size !== metadata.columns.length
    || !Array.isArray(metadata.types) || metadata.types.length !== metadata.columns.length
    || !Array.isArray(metadata.nulls) || metadata.nulls.length !== metadata.rows
    || !Number.isInteger(metadata.rows) || metadata.rows < 1) {
    throw new Error(`The backup manifest for ${metadata.table || 'a table'} is invalid.`);
  }
  const rows = parseCsv(text);
  if (rows.length !== metadata.rows + 1 || rows[0].length !== metadata.columns.length
    || rows[0].some((column, index) => column !== metadata.columns[index])) {
    throw new Error(`The CSV table ${metadata.file} is incomplete or does not match its manifest.`);
  }
  return rows.slice(1).map((row, rowIndex) => {
    if (row.length !== metadata.columns.length) throw new Error(`Row ${rowIndex + 1} in ${metadata.file} has an unexpected number of columns.`);
    const nullColumns = metadata.nulls[rowIndex];
    if (!Array.isArray(nullColumns) || nullColumns.some((column) => !Number.isInteger(column) || column < 0 || column >= metadata.columns.length)
      || new Set(nullColumns).size !== nullColumns.length) {
      throw new Error(`Null markers in ${metadata.file} are invalid.`);
    }
    return Object.fromEntries(metadata.columns.map((column, columnIndex) => {
      if (nullColumns.includes(columnIndex)) {
        if (row[columnIndex] !== '') throw new Error(`Null marker in ${metadata.file} conflicts with its cell value.`);
        return [column, null];
      }
      const value = row[columnIndex];
      const type = metadata.types[columnIndex];
      if (!['string', 'number', 'boolean', 'json', 'mixed'].includes(type)) throw new Error(`Column type in ${metadata.file} is invalid.`);
      if (type === 'number') {
        if (!value.trim() || !Number.isFinite(Number(value))) throw new Error(`A numeric cell in ${metadata.file} is invalid.`);
        return [column, Number(value)];
      }
      if (type === 'boolean') {
        if (value !== 'true' && value !== 'false') throw new Error(`A boolean cell in ${metadata.file} is invalid.`);
        return [column, value === 'true'];
      }
      if (type === 'json' || type === 'mixed') {
        try { return [column, JSON.parse(value) as unknown]; }
        catch { throw new Error(`A structured cell in ${metadata.file} is invalid.`); }
      }
      return [column, value];
    }));
  });
}
