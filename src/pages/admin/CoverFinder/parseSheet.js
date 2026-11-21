// src/pages/admin/CoverFinder/parseSheet.js
// Reads the admin's .xlsx or .csv file in the browser and turns it into
// [{ title, author, isbn }]. Nothing is uploaded to the server at this step.
//
// Column headers are found by name (title / name / book, author / writer, isbn).
// If there are no recognisable headers, column A is the title and column B the author.

import readXlsxFile from 'read-excel-file';
import Papa from 'papaparse';

const TITLE_NAMES = ['title', 'titles', 'name', 'names', 'book', 'book title', 'book name'];
const AUTHOR_NAMES = ['author', 'authors', 'writer', 'author name', 'by'];
const ISBN_NAMES = ['isbn', 'isbn13', 'isbn 13', 'isbn10', 'isbn 10'];

const clean = (v) => (v === null || v === undefined ? '' : String(v)).trim();
const headerKey = (v) => clean(v).toLowerCase().replace(/[^a-z0-9 ]+/g, '').replace(/\s+/g, ' ');

// matrix: array of rows, each row an array of cell values
export function rowsFromMatrix(matrix) {
  const lines = matrix.filter((r) => Array.isArray(r) && r.some((c) => clean(c) !== ''));
  if (lines.length === 0) return { rows: [], skipped: 0 };

  const header = lines[0].map(headerKey);
  const find = (names) => header.findIndex((h) => names.includes(h));
  let titleCol = find(TITLE_NAMES);
  let authorCol = find(AUTHOR_NAMES);
  let isbnCol = find(ISBN_NAMES);

  let body;
  if (titleCol !== -1 || authorCol !== -1 || isbnCol !== -1) {
    if (titleCol === -1) titleCol = header.findIndex((_, i) => i !== authorCol && i !== isbnCol);
    body = lines.slice(1);
  } else {
    titleCol = 0;
    authorCol = lines[0].length > 1 ? 1 : -1;
    body = lines;
  }

  const rows = [];
  const seen = new Set();
  let skipped = 0;
  for (const line of body) {
    const title = clean(line[titleCol]);
    if (!title) {
      skipped++;
      continue;
    }
    const author = authorCol >= 0 ? clean(line[authorCol]) : '';
    const isbn = isbnCol >= 0 ? clean(line[isbnCol]).replace(/\.0$/, '') : '';
    const key = `${title.toLowerCase()}|${author.toLowerCase()}`;
    if (seen.has(key)) {
      skipped++;
      continue;
    }
    seen.add(key);
    rows.push({ title, author, isbn });
  }
  return { rows, skipped };
}

export async function readSheetFile(file) {
  const name = file.name.toLowerCase();
  let matrix;
  if (name.endsWith('.xlsx')) {
    matrix = await readXlsxFile(file); // first sheet
  } else if (name.endsWith('.csv')) {
    matrix = await new Promise((resolve, reject) => {
      Papa.parse(file, { skipEmptyLines: true, complete: (r) => resolve(r.data), error: reject });
    });
  } else {
    throw new Error('Please upload an .xlsx or .csv file. For an old .xls file, open it in Excel and use Save As .xlsx.');
  }
  return rowsFromMatrix(matrix);
}
