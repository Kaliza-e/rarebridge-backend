import assert from 'assert';
import {
  createDiseaseNumberAllocator,
  extractNumericDiseaseIndex,
} from './disease-number.util';
import { GoogleSheetsService } from './google-sheets.service';
import { ValidationService } from '../validation/validation.service';

/**
 * In-memory mock of Google Sheets v4 values API to test multi-batch
 * sequential Disease No. indexing across consecutive parsing sessions.
 */
function createMockSheetsService(initialRows: string[][]) {
  const sheetData: string[][] = initialRows.map(r => [...r]);

  const service = Object.create(GoogleSheetsService.prototype) as GoogleSheetsService;
  (service as any).sheets = {
    spreadsheets: {
      values: {
        get: async () => ({
          data: { values: sheetData.map(r => [...r]) },
        }),
        batchUpdate: async ({ requestBody }: any) => {
          for (const item of requestBody.data) {
            const match = String(item.range).match(/![A-Z]+(\d+):/);
            if (!match) throw new Error(`Unexpected update range: ${item.range}`);
            const rowIndex = Number.parseInt(match[1], 10) - 1;
            sheetData[rowIndex] = [...item.values[0]];
          }
          return { data: {} };
        },
        append: async ({ requestBody }: any) => {
          for (const row of requestBody.values) {
            sheetData.push([...row]);
          }
          return { data: {} };
        },
      },
    },
  };

  return { service, sheetData };
}

async function runTests() {
  console.log('Running Disease No. Dynamic Indexing Tests...\n');

  // 1. Unit tests for extractNumericDiseaseIndex
  assert.strictEqual(extractNumericDiseaseIndex('1'), 1);
  assert.strictEqual(extractNumericDiseaseIndex(' 42 '), 42);
  assert.strictEqual(extractNumericDiseaseIndex('#7'), 7);
  assert.strictEqual(extractNumericDiseaseIndex('12.'), 12);
  assert.strictEqual(extractNumericDiseaseIndex(9), 9);
  assert.strictEqual(extractNumericDiseaseIndex(''), null);
  assert.strictEqual(extractNumericDiseaseIndex('0'), null);
  assert.strictEqual(extractNumericDiseaseIndex('-3'), null);
  assert.strictEqual(extractNumericDiseaseIndex('RB1A2B3C4D'), null);
  assert.strictEqual(extractNumericDiseaseIndex('RD001'), null);
  console.log('✓ Test 1 — extractNumericDiseaseIndex parsing: PASSED');

  // 2. Unit tests for createDiseaseNumberAllocator with gaps & legacy IDs
  const alloc = createDiseaseNumberAllocator(['1', '2', '10', 'RB99887766', '', '#4']);
  assert.strictEqual(alloc.highestExisting, 10);
  assert.strictEqual(alloc.has('10'), true);
  assert.strictEqual(alloc.has('4'), true);
  assert.strictEqual(alloc.has('RB99887766'), true);
  assert.strictEqual(alloc.next(), '11');
  assert.strictEqual(alloc.next(), '12');
  console.log('✓ Test 2 — Allocator handles gaps and legacy non-numeric IDs: PASSED');

  // 3. Multi-session consecutive batches starting from an empty sheet
  const headers = ['Disease No.', 'Disease Name', 'Category', 'Overview', 'Doc ID'];
  const { service, sheetData } = createMockSheetsService([headers]);

  // Session 1: Initial batch of 3 diseases (no diseaseNumber provided)
  const batch1 = [
    { name: 'Amyloidosis', category: 'Multi-System', overview: 'Overview 1', docId: 'doc-1' },
    { name: 'Adrenocortical Carcinoma', category: 'Cancer', overview: 'Overview 2', docId: 'doc-2' },
    { name: 'Alexander Disease', category: 'Neurological', overview: 'Overview 3', docId: 'doc-3' },
  ];
  const res1 = await service.upsertDiseaseRows(batch1, 'sheet-1', 'Disease Information!A:E');
  assert.strictEqual(res1.inserted, 3);
  assert.deepStrictEqual(
    sheetData.slice(1).map(r => [r[0], r[1]]),
    [
      ['1', 'Amyloidosis'],
      ['2', 'Adrenocortical Carcinoma'],
      ['3', 'Alexander Disease'],
    ],
  );
  console.log('✓ Test 3 — Session 1 (empty sheet) assigns 1, 2, 3: PASSED');

  // Session 2: Second batch of 2 new diseases (must continue at 4, 5 — never restart at 1)
  const batch2 = [
    { name: 'Adrenoleukodystrophy', category: 'Neurological', overview: 'Overview 4', docId: 'doc-4' },
    { name: 'Batten Disease', category: 'Genetic', overview: 'Overview 5', docId: 'doc-5' },
  ];
  const res2 = await service.upsertDiseaseRows(batch2, 'sheet-1', 'Disease Information!A:E');
  assert.strictEqual(res2.inserted, 2);
  assert.strictEqual(res2.updated, 0);
  assert.deepStrictEqual(
    sheetData.slice(1).map(r => [r[0], r[1]]),
    [
      ['1', 'Amyloidosis'],
      ['2', 'Adrenocortical Carcinoma'],
      ['3', 'Alexander Disease'],
      ['4', 'Adrenoleukodystrophy'],
      ['5', 'Batten Disease'],
    ],
  );
  console.log('✓ Test 4 — Session 2 continues sequentially at 4, 5: PASSED');

  // Session 3: Batch whose incoming diseaseNumber restarts at 1, 2 (regression test!)
  const batch3 = [
    { diseaseNumber: '1', name: 'Angiosarcoma', category: 'Cancer', overview: 'Overview 6', docId: 'doc-6' },
    { diseaseNumber: '2', name: 'Amyotrophic Lateral Sclerosis', category: 'Neurological', overview: 'Overview 7', docId: 'doc-7' },
  ];
  const res3 = await service.upsertDiseaseRows(batch3, 'sheet-1', 'Disease Information!A:E');
  assert.strictEqual(res3.inserted, 2);
  assert.strictEqual(res3.updated, 0);
  assert.deepStrictEqual(
    sheetData.slice(1).map(r => [r[0], r[1]]),
    [
      ['1', 'Amyloidosis'],
      ['2', 'Adrenocortical Carcinoma'],
      ['3', 'Alexander Disease'],
      ['4', 'Adrenoleukodystrophy'],
      ['5', 'Batten Disease'],
      ['6', 'Angiosarcoma'],
      ['7', 'Amyotrophic Lateral Sclerosis'],
    ],
  );
  console.log('✓ Test 5 — Session 3 ignores stale incoming 1, 2 and assigns 6, 7 without overwriting: PASSED');

  // Session 4: Mixed batch with updates (by name and by docId), duplicate in same batch, and new diseases
  const batch4 = [
    { name: 'Amyloidosis', category: 'Multi-System', overview: 'Updated Overview 1', docId: 'doc-1' },
    { name: 'Alexander Disease (Updated Title)', category: 'Neurological', overview: 'Updated Overview 3', docId: 'doc-3' },
    { name: 'Castleman Disease', category: 'Autoimmune', overview: 'Overview 8', docId: 'doc-8' },
    { name: 'Castleman Disease', category: 'Autoimmune', overview: 'Overview 8 refined', docId: 'doc-8' },
    { name: 'Krabbe Disease', category: 'Metabolic', overview: 'Overview 9', docId: 'doc-9' },
  ];
  const res4 = await service.upsertDiseaseRows(batch4, 'sheet-1', 'Disease Information!A:E');
  assert.strictEqual(res4.updated, 2);
  assert.strictEqual(res4.inserted, 2);
  assert.deepStrictEqual(
    sheetData.slice(1).map(r => [r[0], r[1]]),
    [
      ['1', 'Amyloidosis'],
      ['2', 'Adrenocortical Carcinoma'],
      ['3', 'Alexander Disease (Updated Title)'],
      ['4', 'Adrenoleukodystrophy'],
      ['5', 'Batten Disease'],
      ['6', 'Angiosarcoma'],
      ['7', 'Amyotrophic Lateral Sclerosis'],
      ['8', 'Castleman Disease'],
      ['9', 'Krabbe Disease'],
    ],
  );
  assert.strictEqual(sheetData[1][3], 'Updated Overview 1');
  assert.strictEqual(sheetData[8][3], 'Overview 8 refined');
  console.log('✓ Test 6 — Session 4 preserves existing IDs on updates, deduplicates in-batch, assigns 8, 9: PASSED');

  // Verify zero duplicate Disease No. across entire sheet
  const allNumbers = sheetData.slice(1).map(r => r[0]);
  assert.strictEqual(new Set(allNumbers).size, allNumbers.length, 'No duplicate Disease No. values allowed');
  console.log('✓ Test 7 — Zero duplicate Disease No. across all 9 records: PASSED');

  // Session 5: Pre-existing sheet with non-contiguous gaps and legacy RB hash IDs
  const { service: gappedService, sheetData: gappedSheet } = createMockSheetsService([
    headers,
    ['1', 'Existing One', 'Genetic', 'O1', 'd1'],
    ['15', 'Existing Fifteen', 'Cancer', 'O15', 'd15'],
    ['RB1234ABCD', 'Legacy Hash Disease', 'Metabolic', 'O3', 'd3'],
    ['7', 'Out Of Order Seven', 'Vascular', 'O7', 'd7'],
  ]);
  const res5 = await gappedService.upsertDiseaseRows(
    [
      { name: 'Legacy Hash Disease', category: 'Metabolic', overview: 'O3 updated', docId: 'd3' },
      { name: 'Brand New Disease A', category: 'Genetic', overview: 'New A', docId: 'd16' },
      { name: 'Brand New Disease B', category: 'Genetic', overview: 'New B', docId: 'd17' },
    ],
    'sheet-2',
    'Disease Information!A:E',
  );
  assert.strictEqual(res5.updated, 1);
  assert.strictEqual(res5.inserted, 2);
  assert.deepStrictEqual(
    gappedSheet.slice(1).map(r => [r[0], r[1]]),
    [
      ['1', 'Existing One'],
      ['15', 'Existing Fifteen'],
      ['RB1234ABCD', 'Legacy Hash Disease'],
      ['7', 'Out Of Order Seven'],
      ['16', 'Brand New Disease A'],
      ['17', 'Brand New Disease B'],
    ],
  );
  console.log('✓ Test 8 — Non-contiguous gaps & legacy RB IDs preserved, new rows continue at 16, 17: PASSED');

  // Test 9: ValidationService.transformGoogleSheetsData never duplicates or resets to 1
  const validationService = new ValidationService();
  const transformed = validationService.transformGoogleSheetsData([
    { diseaseNumber: '1', name: 'Disease A' },
    { diseaseNumber: '5', name: 'Disease B' },
    { diseaseNumber: '', name: 'Disease Missing Num 1' },
    { diseaseNumber: '3', name: 'Disease C' },
    { name: 'Disease Missing Num 2' },
  ]);
  assert.deepStrictEqual(
    transformed.map(d => [d.diseaseNumber, d.name]),
    [
      ['1', 'Disease A'],
      ['5', 'Disease B'],
      ['6', 'Disease Missing Num 1'],
      ['3', 'Disease C'],
      ['7', 'Disease Missing Num 2'],
    ],
  );
  console.log('✓ Test 9 — ValidationService.transformGoogleSheetsData assigns 6, 7 without collisions: PASSED');

  console.log('\n🎉 ALL 9/9 DISEASE NO. INDEXING TESTS PASSED!');
}

runTests().catch(err => {
  console.error('❌ Disease No. indexing tests FAILED:', err);
  process.exit(1);
});
