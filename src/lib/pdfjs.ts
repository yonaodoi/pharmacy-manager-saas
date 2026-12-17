/* Loads the PDF reader (used to read imported product lists and uploaded letterheads).
 * Its worker file is shipped in /public so it works the same on every computer. */
export async function loadPdfjs() {
  const lib = await import('pdfjs-dist/build/pdf.mjs');
  if (lib.GlobalWorkerOptions && !lib.GlobalWorkerOptions.workerSrc) lib.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
  return lib as { getDocument: (src: any) => { promise: Promise<any> } };
}
