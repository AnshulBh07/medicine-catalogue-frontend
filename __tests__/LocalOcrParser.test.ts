import { localOcrParser, parseLocalOcrResult } from '../src/services/localOcrParser';
import type {
  OcrImageRecognitionResult,
  OcrRecognitionResult,
  OcrTextBlock,
} from '../src/types/ocr';

/**
 * Helper to build realistic structured Phase 1 ML Kit OCR fixtures.
 * NOTE: Synthetic fixtures verify deterministic parser logic only; they do NOT
 * constitute proof of on-device ML Kit optical recognition accuracy.
 */
function makeImageResult(
  lines: Array<string | { text: string; top?: number; left?: number; height?: number }>,
  uri = 'file:///cache/photo-0.jpg',
  label = 'Front Packaging',
): OcrImageRecognitionResult {
  const blocks: OcrTextBlock[] = lines.map((entry, idx) => {
    const text = typeof entry === 'string' ? entry : entry.text;
    const top = typeof entry === 'string' ? idx * 36 : (entry.top ?? idx * 36);
    const left = typeof entry === 'string' ? 10 : (entry.left ?? 10);
    const height = typeof entry === 'string' ? 28 : (entry.height ?? 28);
    return {
      text,
      frame: { left, top, width: 320, height },
      recognizedLanguages: ['en'],
      lines: [
        {
          text,
          frame: { left, top, width: 320, height },
          recognizedLanguages: ['en'],
          elements: text.split(/\s+/).map((w) => ({ text: w })),
        },
      ],
    };
  });

  const fullText = blocks.map((b) => b.text).join('\n');
  return {
    imageUri: uri,
    label,
    text: fullText,
    blocks,
    lineCount: blocks.length,
    durationMs: 120,
  };
}

function makeRecognitionResult(
  images: OcrImageRecognitionResult[],
): OcrRecognitionResult {
  return {
    text: images.map((i) => i.text).join('\n\n'),
    blocks: images.flatMap((i) => i.blocks),
    images,
    photosProcessed: images.length,
    totalBlocks: images.reduce((acc, i) => acc + i.blocks.length, 0),
    totalLines: images.reduce((acc, i) => acc + i.lineCount, 0),
    durationMs: images.reduce((acc, i) => acc + i.durationMs, 0),
    engine: 'mlkit-on-device',
    script: 'Latin',
  };
}

describe('Local Deterministic Pharmacy OCR Parser (Phase 2)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('1. parses simple tablet packaging with full field provenance and zero network calls', () => {
    const fetchSpy = jest.spyOn(global, 'fetch');
    const fixture = makeRecognitionResult([
      makeImageResult([
        'SCHEDULE H PRESCRIPTION DRUG - CAUTION',
        { text: 'Dolo-650 Tablets', top: 40, height: 38 },
        'Each uncoated tablet contains:',
        'Paracetamol IP 650 mg',
        'Strip of 15 Tablets',
        'Batch No. G24019',
        'MFG: 03/2024',
        'EXP: 02/2027',
        'M.R.P. ₹ 34.15 per strip (Incl. of all taxes)',
        'Manufactured by: Micro Labs Limited',
      ]),
    ]);

    const parsed = parseLocalOcrResult(fixture);

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(parsed.parserEngine).toBe('local-deterministic-ts');
    expect(parsed.status).toBe('EXTRACTED');
    expect(parsed.missingFields).toEqual([]);
    expect(parsed.originalText).toContain('Dolo-650 Tablets');

    expect(parsed.medicineName?.value).toBe('Dolo-650 Tablets');
    expect(parsed.medicineName?.sourceImageIndex).toBe(0);
    expect(parsed.dosageForm?.value.form).toBe('TABLET');
    expect(parsed.compositionText?.value).toContain('Paracetamol IP 650 mg');
    expect(parsed.strength?.value.displayText).toBe('650 mg');
    expect(parsed.packSize?.value).toMatchObject({ quantity: 15, unit: 'TABLET' });
    expect(parsed.batchNumber?.value).toBe('G24019');
    expect(parsed.manufacturingDate?.value).toMatchObject({
      year: 2024,
      month: 3,
      day: null,
      precision: 'MONTH_YEAR',
      normalized: '2024-03',
    });
    expect(parsed.expiryDate?.value).toMatchObject({
      year: 2027,
      month: 2,
      day: null,
      precision: 'MONTH_YEAR',
      normalized: '2027-02',
    });
    expect(parsed.mrp?.value).toMatchObject({
      amount: 34.15,
      currency: 'INR',
      currencySymbol: '₹',
      priceBasis: 'PER_PACK',
    });
    expect(parsed.manufacturer?.value).toMatchObject({
      name: 'Micro Labs Limited',
      role: 'MANUFACTURER',
    });
  });

  it('2. parses capsule packaging accurately', () => {
    const fixture = makeRecognitionResult([
      makeImageResult([
        'Omez 20 Capsules',
        'Each hard gelatin capsule contains:',
        'Omeprazole IP 20 mg',
        'Pack of 20 Capsules',
        'B.No. DR8821',
        'MFD. AUG 2024',
        'EXP. JUL 2026',
        'MRP Rs. 62.50 per pack',
        'Mfd. by: Dr. Reddy Laboratories Ltd',
      ]),
    ]);

    const parsed = parseLocalOcrResult(fixture);

    expect(parsed.medicineName?.value).toBe('Omez 20 Capsules');
    expect(parsed.dosageForm?.value.form).toBe('CAPSULE');
    expect(parsed.strength?.value.displayText).toBe('20 mg');
    expect(parsed.packSize?.value).toMatchObject({ quantity: 20, unit: 'CAPSULE' });
    expect(parsed.batchNumber?.value).toBe('DR8821');
    expect(parsed.manufacturingDate?.value.normalized).toBe('2024-08');
    expect(parsed.expiryDate?.value.normalized).toBe('2026-07');
    expect(parsed.mrp?.value.amount).toBe(62.5);
  });

  it('3. parses syrup packaging with ratio strength (5 mg/5 ml) and bottle volume without confusing them', () => {
    const fixture = makeRecognitionResult([
      makeImageResult([
        'Cetirizine Oral Syrup',
        'Each 5 ml contains:',
        'Cetirizine Hydrochloride IP 5 mg/5 ml',
        'Bottle of 60 ml',
        'Batch No: SYP4402',
        'MFG: 01/2025 EXP: 12/2026',
        'MRP Rs. 48.00 per bottle',
        'Manufactured by: Cipla Limited',
      ]),
    ]);

    const parsed = parseLocalOcrResult(fixture);

    expect(parsed.dosageForm?.value.form).toBe('SYRUP');
    expect(parsed.strength?.value.components[0]).toMatchObject({
      amount: 5,
      unit: 'MG',
      perAmount: 5,
      perUnit: 'ML',
      formatted: '5 mg/5 ml',
    });
    expect(parsed.packSize?.value).toMatchObject({ quantity: 60, unit: 'ML' });
    expect(parsed.batchNumber?.value).toBe('SYP4402');
    expect(parsed.manufacturingDate?.value.normalized).toBe('2025-01');
    expect(parsed.expiryDate?.value.normalized).toBe('2026-12');
    expect(parsed.mrp?.value.priceBasis).toBe('PER_PACK');
  });

  it('4. parses injection packaging with gram strength and vial pack unit', () => {
    const fixture = makeRecognitionResult([
      makeImageResult([
        'Monocef 1 g Injection',
        'For IV / IM Use Only',
        'Each vial contains:',
        'Ceftriaxone Sodium IP eq. to Anhydrous Ceftriaxone 1 g',
        '1 Vial',
        'Lot No: INJ9912A',
        'MFG DATE: 15/04/2025',
        'EXP DATE: 14/04/2027',
        'MRP INR 68.40 per vial',
        'Manufactured by: Aristo Pharmaceuticals Pvt Ltd',
      ]),
    ]);

    const parsed = parseLocalOcrResult(fixture);

    expect(parsed.medicineName?.value).toBe('Monocef 1 g Injection');
    expect(parsed.dosageForm?.value.form).toBe('INJECTION');
    expect(parsed.strength?.value.components[0]).toMatchObject({
      amount: 1,
      unit: 'G',
    });
    expect(parsed.packSize?.value).toMatchObject({ quantity: 1, unit: 'VIAL' });
    expect(parsed.batchNumber?.value).toBe('INJ9912A');
    expect(parsed.manufacturingDate?.value).toMatchObject({
      year: 2025,
      month: 4,
      day: 15,
      precision: 'FULL_DATE',
      normalized: '2025-04-15',
    });
    expect(parsed.expiryDate?.value).toMatchObject({
      year: 2027,
      month: 4,
      day: 14,
      precision: 'FULL_DATE',
      normalized: '2027-04-14',
    });
    expect(parsed.mrp?.value).toMatchObject({
      amount: 68.4,
      currency: 'INR',
      currencySymbol: 'INR',
    });
  });

  it('5. parses medicine with multiple active ingredients in composition', () => {
    const fixture = makeRecognitionResult([
      makeImageResult([
        'Augmentin 625 Duo Tablets',
        'Composition:',
        'Amoxycillin Trihydrate IP eq. to Amoxycillin 500 mg',
        'Potassium Clavulanate Diluted IP eq. to Clavulanic Acid 125 mg',
        '10 Tablets',
        'B/N: AUG2025',
      ]),
    ]);

    const parsed = parseLocalOcrResult(fixture);

    expect(parsed.medicineName?.value).toBe('Augmentin 625 Duo Tablets');
    expect(parsed.compositionText?.value).toContain('Amoxycillin 500 mg');
    expect(parsed.compositionText?.value).toContain('Clavulanic Acid 125 mg');
    expect(parsed.strength?.value.components).toHaveLength(2);
    expect(parsed.strength?.value.displayText).toBe('500 mg + 125 mg');
    expect(parsed.batchNumber?.value).toBe('AUG2025');
  });

  it('6. parses strengths across multiple units (mcg, IU, percent concentration)', () => {
    const vitaminFixture = makeRecognitionResult([
      makeImageResult([
        'Neurobion Forte Drops',
        'Each ml contains:',
        'Methylcobalamin 500 mcg',
        'Cholecalciferol 1000 IU',
        'Bottle of 15 ml',
      ]),
    ]);
    const vitParsed = parseLocalOcrResult(vitaminFixture);
    expect(vitParsed.strength?.value.components).toHaveLength(2);
    expect(vitParsed.strength?.value.components[0]).toMatchObject({
      amount: 500,
      unit: 'MCG',
    });
    expect(vitParsed.strength?.value.components[1]).toMatchObject({
      amount: 1000,
      unit: 'IU',
    });
    expect(vitParsed.dosageForm?.value.form).toBe('DROPS');

    const gelFixture = makeRecognitionResult([
      makeImageResult([
        'Diclofenac Gel',
        'Composition: Diclofenac Diethylamine 1.16% w/w',
        'Tube of 30 g',
      ]),
    ]);
    const gelParsed = parseLocalOcrResult(gelFixture);
    expect(gelParsed.dosageForm?.value.form).toBe('GEL');
    expect(gelParsed.strength?.value.components[0]).toMatchObject({
      amount: 1.16,
      unit: 'PERCENT',
    });
    expect(gelParsed.packSize?.value).toMatchObject({ quantity: 30, unit: 'G' });
  });

  it('7. recognizes batch number label variations and ignores arbitrary unlabeled numbers', () => {
    const variations = [
      { line: 'Batch Number: BN-4491', expected: 'BN-4491' },
      { line: 'B.No. X99812', expected: 'X99812' },
      { line: 'B/N: LT24/09', expected: 'LT24/09' },
      { line: 'Lot Number: LOT772', expected: 'LOT772' },
    ];

    for (const v of variations) {
      const parsed = parseLocalOcrResult(
        makeRecognitionResult([makeImageResult(['TestMed 10 mg Tablet', v.line])]),
      );
      expect(parsed.batchNumber?.value).toBe(v.expected);
    }

    // Arbitrary long number without batch label must NOT be treated as batch number
    const unlabeled = parseLocalOcrResult(
      makeRecognitionResult([
        makeImageResult(['TestMed 10 mg Tablet', '8901234567890', '9876543210']),
      ]),
    );
    expect(unlabeled.batchNumber).toBeNull();
  });

  it('8. parses MFG and EXP dates without inventing days and allows historical/expired dates', () => {
    const fixture = makeRecognitionResult([
      makeImageResult([
        'OldBatch 500 mg Tablet',
        'MFD: MAR 2021',
        'EXP: FEB 2023',
      ]),
    ]);

    const parsed = parseLocalOcrResult(fixture);

    expect(parsed.manufacturingDate?.value).toMatchObject({
      year: 2021,
      month: 3,
      day: null,
      precision: 'MONTH_YEAR',
      normalized: '2021-03',
    });
    expect(parsed.expiryDate?.value).toMatchObject({
      year: 2023,
      month: 2,
      day: null,
      precision: 'MONTH_YEAR',
      normalized: '2023-02',
    });
    // Historical/expired batch dates must NOT produce a validation error
    expect(parsed.validationErrors).toEqual([]);
  });

  it('9. parses MRP with ₹, Rs., and INR formatting accurately', () => {
    const rupeeSymbol = parseLocalOcrResult(
      makeRecognitionResult([
        makeImageResult(['Pan 40 Tablet', 'M.R.P. ₹155.00 per strip']),
      ]),
    );
    expect(rupeeSymbol.mrp?.value).toMatchObject({
      amount: 155,
      currency: 'INR',
      currencySymbol: '₹',
      priceBasis: 'PER_PACK',
    });

    const rsFormat = parseLocalOcrResult(
      makeRecognitionResult([
        makeImageResult(['Pan 40 Tablet', 'Maximum Retail Price Rs. 155.50']),
      ]),
    );
    expect(rsFormat.mrp?.value).toMatchObject({
      amount: 155.5,
      currency: 'INR',
      currencySymbol: 'Rs.',
    });
  });

  it('10. extracts both manufacturer and marketer when both appear together without treating them as brand name', () => {
    const fixture = makeRecognitionResult([
      makeImageResult([
        'Manufactured by: Acme Pharma Pvt Ltd',
        'Marketed by: Sun Pharma Laboratories Ltd',
        'Azithral 500 Tablets',
        'Each tablet contains: Azithromycin 500 mg',
      ]),
    ]);

    const parsed = parseLocalOcrResult(fixture);

    expect(parsed.manufacturer?.value).toMatchObject({
      name: 'Acme Pharma Pvt Ltd',
      role: 'MANUFACTURER',
      marketerName: 'Sun Pharma Laboratories Ltd',
    });
    expect(parsed.medicineName?.value).toBe('Azithral 500 Tablets');
  });

  it('11. leaves missing fields as null and lists them in missingFields rather than guessing', () => {
    const fixture = makeRecognitionResult([
      makeImageResult(['Calpol 500 Tablet', 'Batch No: CP01']),
    ]);

    const parsed = parseLocalOcrResult(fixture);

    expect(parsed.status).toBe('PARTIAL');
    expect(parsed.medicineName?.value).toBe('Calpol 500 Tablet');
    expect(parsed.batchNumber?.value).toBe('CP01');
    expect(parsed.dosageForm?.value.form).toBe('TABLET');

    expect(parsed.compositionText).toBeNull();
    expect(parsed.mrp).toBeNull();
    expect(parsed.manufacturingDate).toBeNull();
    expect(parsed.expiryDate).toBeNull();
    expect(parsed.manufacturer).toBeNull();
    expect(parsed.packSize).toBeNull();
    expect(parsed.missingFields).toEqual(
      expect.arrayContaining([
        'compositionText',
        'mrp',
        'manufacturingDate',
        'expiryDate',
        'manufacturer',
        'packSize',
      ]),
    );
  });

  it('12. handles poor OCR spacing, hyphen-broken words, and out-of-order bounding boxes', () => {
    const fixture = makeRecognitionResult([
      makeImageResult([
        { text: 'M.R.P.   :   Rs.   85.00', top: 220, left: 10 },
        { text: 'B.No.   :   AB991', top: 180, left: 10 },
        { text: 'amol IP 500 mg', top: 130, left: 10 },
        { text: 'Composition: Paracet-', top: 100, left: 10 },
        { text: 'Crocin Advance Tablets', top: 20, left: 10, height: 40 },
      ]),
    ]);

    const parsed = parseLocalOcrResult(fixture);

    expect(parsed.medicineName?.value).toBe('Crocin Advance Tablets');
    expect(parsed.compositionText?.value).toContain('Paracetamol IP 500 mg');
    expect(parsed.strength?.value.displayText).toBe('500 mg');
    expect(parsed.batchNumber?.value).toBe('AB991');
    expect(parsed.mrp?.value.amount).toBe(85);
  });

  it('13. normalizes O/0 and I/1 strictly in numeric fields without corrupting text names', () => {
    const fixture = makeRecognitionResult([
      makeImageResult([
        'OFLOXACIN 2OO mg Tablet',
        'Composition: Ofloxacin IP 2OO mg',
        'MFG: O3/2O24',
        'EXP: I2/2O26',
        'MRP Rs. I2O.5O',
      ]),
    ]);

    const parsed = parseLocalOcrResult(fixture);

    // Non-numeric text preserves letters O and I cleanly
    expect(parsed.compositionText?.value).toContain('Ofloxacin');
    // Numeric fields normalize O->0 and I->1 accurately
    expect(parsed.strength?.value.components[0].amount).toBe(200);
    expect(parsed.manufacturingDate?.value.normalized).toBe('2024-03');
    expect(parsed.expiryDate?.value.normalized).toBe('2026-12');
    expect(parsed.mrp?.value.amount).toBe(120.5);
  });

  it('14. deduplicates repeated OCR lines from overlapping blocks without creating false conflicts', () => {
    const fixture = makeRecognitionResult([
      makeImageResult([
        'Dolo-650 Tablets',
        'Dolo-650 Tablets',
        'Batch No. G24019',
        'Batch No.   G24019',
        'MRP Rs. 34.15',
        'MRP Rs. 34.15',
      ]),
    ]);

    const parsed = parseLocalOcrResult(fixture);

    expect(parsed.conflictingFields).toEqual([]);
    expect(parsed.ambiguousFields).toEqual([]);
    expect(parsed.batchNumber?.value).toBe('G24019');
    expect(parsed.mrp?.value.amount).toBe(34.15);
  });

  it('15. aggregates complementary fields across multiple photographs while preserving sourceImageIndex', () => {
    const frontPhoto = makeImageResult(
      ['Pantop 40 Tablets', 'Strip of 15 Tablets'],
      'file:///cache/front.jpg',
      'Front Packaging',
    );
    const backPhoto = makeImageResult(
      [
        'Composition: Pantoprazole Sodium IP 40 mg',
        'Manufactured by: Aristo Pharmaceuticals',
      ],
      'file:///cache/back.jpg',
      'Back / Composition',
    );
    const flapPhoto = makeImageResult(
      ['B.No. PN4401', 'MFG: 05/2025', 'EXP: 04/2027', 'MRP ₹ 145.00 per strip'],
      'file:///cache/flap.jpg',
      'Side Flap / MRP & Batch',
    );

    const parsed = parseLocalOcrResult(
      makeRecognitionResult([frontPhoto, backPhoto, flapPhoto]),
    );

    expect(parsed.photosAnalyzed).toBe(3);
    expect(parsed.status).toBe('EXTRACTED');
    expect(parsed.medicineName?.sourceImageIndex).toBe(0);
    expect(parsed.packSize?.sourceImageIndex).toBe(0);
    expect(parsed.compositionText?.sourceImageIndex).toBe(1);
    expect(parsed.manufacturer?.sourceImageIndex).toBe(1);
    expect(parsed.batchNumber?.sourceImageIndex).toBe(2);
    expect(parsed.expiryDate?.sourceImageIndex).toBe(2);
    expect(parsed.mrp?.sourceImageIndex).toBe(2);
  });

  it('16. preserves conflicting batch, expiry, and strength values across photos without silently overwriting', () => {
    const photo1 = makeImageResult(
      [
        'Amox 500 Capsule',
        'Composition: Amoxicillin 500 mg',
        'Batch No: B1001',
        'EXP: 06/2026',
      ],
      'file:///cache/p1.jpg',
    );
    const photo2 = makeImageResult(
      [
        'Amox 250 Capsule',
        'Composition: Amoxicillin 250 mg',
        'Batch No: B2002',
        'EXP: 11/2027',
      ],
      'file:///cache/p2.jpg',
    );

    const parsed = parseLocalOcrResult(makeRecognitionResult([photo1, photo2]));

    expect(parsed.status).toBe('AMBIGUOUS');
    expect(parsed.batchNumber).toBeNull();
    expect(parsed.expiryDate).toBeNull();
    expect(parsed.strength).toBeNull();

    const conflictFields = parsed.conflictingFields.map((c) => c.field);
    expect(conflictFields).toEqual(
      expect.arrayContaining(['batchNumber', 'expiryDate', 'strength']),
    );

    const batchConflict = parsed.conflictingFields.find(
      (c) => c.field === 'batchNumber',
    );
    expect(batchConflict?.values).toEqual([
      expect.objectContaining({ value: 'B1001', sourceImageIndex: 0 }),
      expect.objectContaining({ value: 'B2002', sourceImageIndex: 1 }),
    ]);
  });

  it('17. rejects invalid calendar dates and flags expiry preceding manufacturing date', () => {
    const invalidFixture = makeRecognitionResult([
      makeImageResult([
        'TestTab 10 mg Tablet',
        'MFG: 31/02/2025',
        'EXP: 13/2027',
      ]),
    ]);

    const invalidParsed = parseLocalOcrResult(invalidFixture);
    expect(invalidParsed.manufacturingDate).toBeNull();
    expect(invalidParsed.expiryDate).toBeNull();
    expect(invalidParsed.validationErrors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ field: 'manufacturingDate', code: 'INVALID_CALENDAR_DATE' }),
        expect.objectContaining({ field: 'expiryDate', code: 'INVALID_CALENDAR_DATE' }),
      ]),
    );

    const invertedFixture = makeRecognitionResult([
      makeImageResult([
        'TestTab 10 mg Tablet',
        'MFG: 08/2026',
        'EXP: 02/2025',
      ]),
    ]);
    const invertedParsed = parseLocalOcrResult(invertedFixture);
    expect(invertedParsed.validationErrors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          field: 'expiryDate',
          code: 'EXPIRY_BEFORE_MANUFACTURING',
        }),
      ]),
    );
  });

  it('18. flags ambiguous standalone strengths instead of silently picking one', () => {
    const fixture = makeRecognitionResult([
      makeImageResult([
        'CardioMed Tablets',
        'Available in 250 mg',
        'Also 500 mg',
        'Batch No: CM10',
      ]),
    ]);

    const parsed = parseLocalOcrResult(fixture);

    expect(parsed.strength).toBeNull();
    expect(parsed.status).toBe('AMBIGUOUS');
    expect(parsed.ambiguousFields).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          field: 'strength',
          candidates: expect.arrayContaining([
            expect.objectContaining({ value: '250 mg' }),
            expect.objectContaining({ value: '500 mg' }),
          ]),
        }),
      ]),
    );
  });

  it('19. does not mistake GST, discount, purchase rate, or invoice total for MRP', () => {
    const fixture = makeRecognitionResult([
      makeImageResult([
        'Pan 40 Tablets',
        'GST 12% : Rs. 18.00',
        'Discount 10% : Rs. 15.00',
        'Purchase Rate: Rs. 110.00',
        'Net Amount: Rs. 135.00',
        'Grand Total: Rs. 1350.00',
      ]),
    ]);

    const parsed = parseLocalOcrResult(fixture);

    expect(parsed.mrp).toBeNull();
    // GST 12% and Discount 10% must not be mistaken for medicine strength either
    expect(parsed.strength).toBeNull();
  });

  it('20. returns EMPTY with all fields null for unrelated non-medicine text and empty inputs', () => {
    const unrelatedFixture = makeRecognitionResult([
      makeImageResult([
        'WELCOME TO FRESH CAFE',
        'ORDER #441',
        'COLD COFFEE - 180.00',
        'SANDWICH - 220.00',
        'THANK YOU VISIT AGAIN',
      ]),
    ]);

    const parsed = parseLocalOcrResult(unrelatedFixture);

    expect(parsed.status).toBe('EMPTY');
    expect(parsed.medicineName).toBeNull();
    expect(parsed.compositionText).toBeNull();
    expect(parsed.strength).toBeNull();
    expect(parsed.dosageForm).toBeNull();
    expect(parsed.packSize).toBeNull();
    expect(parsed.batchNumber).toBeNull();
    expect(parsed.manufacturingDate).toBeNull();
    expect(parsed.expiryDate).toBeNull();
    expect(parsed.mrp).toBeNull();
    expect(parsed.manufacturer).toBeNull();
    expect(parsed.missingFields).toHaveLength(10);

    // Null / empty input safety
    const emptyParsed = localOcrParser.parse(null);
    expect(emptyParsed.status).toBe('EMPTY');
    expect(emptyParsed.photosAnalyzed).toBe(0);
  });

  /* ------------------------------------------------------------------------ */
  /* Phase 3.3 Real-World Packaging Layout Regression Fixtures                */
  /* NOTE: Synthetic parser regression fixtures derived from Phase 3.2 printed */
  /* layouts — these test deterministic parsing only, NOT native ML Kit OCR.  */
  /* ------------------------------------------------------------------------ */

  describe('Phase 3.3: Real-World Packaging Parser Remediation Regressions', () => {
    it('21. preserves biological/probiotic ingredients and units (Lactic Acid Bacillus 60 million spores, billion CFU) without coercing to mg', () => {
      const fixture = makeRecognitionResult([
        makeImageResult([
          'Composition :',
          'Each film coated tablet contains :',
          'Amoxycillin Trihydrate .................... I.P.',
          'Eq. to Amoxycillin .................... 500 mg.',
          'Potassium Clavulanate Diluted ....... I.P.',
          'Eq. to Clavulanic Acid .............. 125 mg.',
          'Lactic Acid Bacillus 60 million spores',
          'Excipients .................................... q.s.',
          'Colour : Titanium Dioxide .............. I.P.',
          'Mfd. in India by : Polestar Power Industries',
        ]),
      ]);

      const parsed = parseLocalOcrResult(fixture);

      expect(parsed.compositionText?.value).toContain('Amoxycillin 500 mg');
      expect(parsed.compositionText?.value).toContain('Clavulanic Acid 125 mg');
      expect(parsed.compositionText?.value).toContain('Lactic Acid Bacillus 60 million spores');
      // Dotted leaders normalized without breaking decimal/IP abbreviations
      expect(parsed.compositionText?.value).not.toContain('......');
      // Three distinct strength components preserved: 500 mg, 125 mg, 60 million spores (unit: OTHER, never MG)
      expect(parsed.strength?.value.components).toHaveLength(3);
      expect(parsed.strength?.value.components[2]).toMatchObject({
        amount: 60,
        unit: 'OTHER',
        rawUnit: 'million spores',
        formatted: '60 million spores',
      });
      expect(parsed.manufacturer?.value).toMatchObject({
        name: 'Polestar Power Industries',
        role: 'MANUFACTURER',
      });

      // Also verify billion CFU and unquantified probiotic ingredient
      const cfuParsed = parseLocalOcrResult(
        makeRecognitionResult([
          makeImageResult([
            'Enterogermina Suspension',
            'Each 5 ml contains:',
            'Bacillus clausii 2 billion CFU',
            'Lactic Acid Bacillus',
          ]),
        ]),
      );
      expect(cfuParsed.compositionText?.value).toContain('Bacillus clausii 2 billion CFU');
      expect(cfuParsed.compositionText?.value).toContain('Lactic Acid Bacillus');
      expect(cfuParsed.strength?.value.components[0]).toMatchObject({
        amount: 2,
        unit: 'OTHER',
        rawUnit: 'billion CFU',
      });
    });

    it('22. merges manufacturer and marketer independently across multiple photos while catching genuine conflicts', () => {
      // Image 1: Manufacturer, Image 2: Marketer -> merged cleanly with zero conflicts
      const mfgFirst = parseLocalOcrResult(
        makeRecognitionResult([
          makeImageResult(
            ['Each tablet contains: Paracetamol 650 mg', 'Mfd. in India by: Polestar Power Industries'],
            'file:///cache/side1.jpg',
          ),
          makeImageResult(
            ['Marketed by: Curiton Life Sciences Private Limited', 'Batch No. TB260451F'],
            'file:///cache/side2.jpg',
          ),
        ]),
      );
      expect(mfgFirst.conflictingFields).toEqual([]);
      expect(mfgFirst.manufacturer?.value).toMatchObject({
        name: 'Polestar Power Industries',
        role: 'MANUFACTURER',
        marketerName: 'Curiton Life Sciences Private Limited',
        marketerSourceImageIndex: 1,
      });
      expect(mfgFirst.manufacturer?.sourceImageIndex).toBe(0);

      // Reversed order: Marketer on Image 1, Manufacturer on Image 2
      const mktFirst = parseLocalOcrResult(
        makeRecognitionResult([
          makeImageResult(['Marketed by: Curiton Life Sciences Private Limited'], 'file:///cache/p1.jpg'),
          makeImageResult(['Mfg. in India by: Polestar Power Industries'], 'file:///cache/p2.jpg'),
        ]),
      );
      expect(mktFirst.conflictingFields).toEqual([]);
      expect(mktFirst.manufacturer?.value).toMatchObject({
        name: 'Polestar Power Industries',
        role: 'MANUFACTURER',
        marketerName: 'Curiton Life Sciences Private Limited',
        marketerSourceImageIndex: 0,
      });
      expect(mktFirst.manufacturer?.sourceImageIndex).toBe(1);

      // Same manufacturer repeated on multiple images -> no conflict
      const sameMfg = parseLocalOcrResult(
        makeRecognitionResult([
          makeImageResult(['Manufactured in India by: Micro Labs Limited']),
          makeImageResult(['Mfd. by: Micro Labs Limited']),
        ]),
      );
      expect(sameMfg.conflictingFields).toEqual([]);
      expect(sameMfg.manufacturer?.value.name).toBe('Micro Labs Limited');

      // Two genuinely conflicting manufacturers -> flagged in conflictingFields, value null
      const conflictMfg = parseLocalOcrResult(
        makeRecognitionResult([
          makeImageResult(['Mfd. in India by: Polestar Power Industries']),
          makeImageResult(['Manufactured by: Cipla Limited']),
        ]),
      );
      expect(conflictMfg.manufacturer).toBeNull();
      expect(conflictMfg.conflictingFields).toEqual(
        expect.arrayContaining([expect.objectContaining({ field: 'manufacturer' })]),
      );

      // Two genuinely conflicting marketers -> flagged in conflictingFields, value null
      const conflictMkt = parseLocalOcrResult(
        makeRecognitionResult([
          makeImageResult(['Marketed by: Curiton Life Sciences']),
          makeImageResult(['Mktd. by: Sun Pharma Laboratories']),
        ]),
      );
      expect(conflictMkt.manufacturer).toBeNull();
      expect(conflictMkt.conflictingFields).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            field: 'manufacturer',
            reason: expect.stringMatching(/marketer/i),
          }),
        ]),
      );

      // Missing manufacturer with known marketer -> preserved as MARKETER role
      const marketerOnly = parseLocalOcrResult(
        makeRecognitionResult([
          makeImageResult(['Marketed by: Curiton Life Sciences Private Limited']),
        ]),
      );
      expect(marketerOnly.manufacturer?.value).toMatchObject({
        name: 'Curiton Life Sciences Private Limited',
        role: 'MARKETER',
        marketerName: 'Curiton Life Sciences Private Limited',
      });
    });

    it('23. conservatively parses Indian stacked Batch/MFG/EXP/MRP overprint blocks without mistaking Per 10 Tablets for MRP or guessing dates', () => {
      // Valid 4-line overprint
      const validFourLine = parseLocalOcrResult(
        makeRecognitionResult([
          makeImageResult([
            'Batch No., Mfg. Date, Expiry Date &',
            'Max. Retail Price ₹ : (Including GST)',
            'Per 10 Tablets',
            'TB260451F',
            '07/2026',
            '06/2028',
            '257.00',
            'Marketed by: Curiton Life Sciences Private Limited',
          ]),
        ]),
      );
      expect(validFourLine.batchNumber?.value).toBe('TB260451F');
      expect(validFourLine.manufacturingDate?.value.normalized).toBe('2026-07');
      expect(validFourLine.expiryDate?.value.normalized).toBe('2028-06');
      expect(validFourLine.mrp?.value).toMatchObject({
        amount: 257,
        currency: 'INR',
        currencySymbol: '₹',
        priceBasis: 'PER_PACK',
      });
      expect(validFourLine.ambiguousFields).toEqual([]);

      // Degraded/unreadable expiry digit ("0?/2028") -> preserves Mfg & MRP, NEVER invents Expiry, records validationError
      const degradedExpiry = parseLocalOcrResult(
        makeRecognitionResult([
          makeImageResult([
            'Batch No., Mfg. Date, Expiry Date &',
            'Max. Retail Price ₹ : (Including GST)',
            'Per 10 Tablets',
            'TB260451F',
            '07/2026',
            '0?/2028',
            '257.00',
          ]),
        ]),
      );
      expect(degradedExpiry.batchNumber?.value).toBe('TB260451F');
      expect(degradedExpiry.manufacturingDate?.value.normalized).toBe('2026-07');
      expect(degradedExpiry.expiryDate).toBeNull();
      expect(degradedExpiry.mrp?.value.amount).toBe(257);
      expect(degradedExpiry.validationErrors).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ field: 'expiryDate', code: 'UNREADABLE_DATE' }),
        ]),
      );

      // Missing expiry (only 1 date under combined Mfg & Exp header) -> ambiguous, neither guessed
      const singleDateAmbiguous = parseLocalOcrResult(
        makeRecognitionResult([
          makeImageResult([
            'Batch No., Mfg. Date, Expiry Date &',
            'Max. Retail Price ₹ : (Including GST)',
            'Per 10 Tablets',
            'TB260451F',
            '07/2026',
            '257.00',
          ]),
        ]),
      );
      expect(singleDateAmbiguous.manufacturingDate).toBeNull();
      expect(singleDateAmbiguous.expiryDate).toBeNull();
      expect(singleDateAmbiguous.mrp?.value.amount).toBe(257);
      expect(singleDateAmbiguous.ambiguousFields).toEqual(
        expect.arrayContaining([expect.objectContaining({ field: 'expiryDate' })]),
      );

      // Missing MRP -> Per 10 Tablets MUST NOT be extracted as MRP 10.00
      const missingMrp = parseLocalOcrResult(
        makeRecognitionResult([
          makeImageResult([
            'Batch No., Mfg. Date, Expiry Date &',
            'Max. Retail Price ₹ : (Including GST)',
            'Per 10 Tablets',
            'TB260451F',
            '07/2026',
            '06/2028',
          ]),
        ]),
      );
      expect(missingMrp.mrp).toBeNull();

      // Invalid calendar date ("13/2028") -> rejected with validationError
      const invalidDate = parseLocalOcrResult(
        makeRecognitionResult([
          makeImageResult([
            'Batch No., Mfg. Date, Expiry Date & Max. Retail Price ₹',
            'TB260451F',
            '07/2026',
            '13/2028',
            '257.00',
          ]),
        ]),
      );
      expect(invalidDate.expiryDate).toBeNull();
      expect(invalidDate.validationErrors).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ field: 'expiryDate', code: 'INVALID_CALENDAR_DATE' }),
        ]),
      );

      // Inverted/conflicting dates (second date precedes first) -> flagged ambiguous, neither silently swapped
      const invertedDates = parseLocalOcrResult(
        makeRecognitionResult([
          makeImageResult([
            'Batch No., Mfg. Date, Expiry Date & Max. Retail Price ₹',
            'TB260451F',
            '07/2028',
            '06/2026',
            '257.00',
          ]),
        ]),
      );
      expect(invertedDates.manufacturingDate).toBeNull();
      expect(invertedDates.expiryDate).toBeNull();
      expect(invertedDates.validationErrors).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ field: 'expiryDate', code: 'EXPIRY_BEFORE_MANUFACTURING' }),
        ]),
      );

      // Malformed batch token ("??") -> batchNumber stays null
      const badBatch = parseLocalOcrResult(
        makeRecognitionResult([
          makeImageResult([
            'Batch No., Mfg. Date, Expiry Date & Max. Retail Price ₹',
            '??',
            '07/2026',
            '06/2028',
            '257.00',
          ]),
        ]),
      );
      expect(badBatch.batchNumber).toBeNull();
      expect(badBatch.mrp?.value.amount).toBe(257);
    });

    it('24. preserves multi-tier pack sizes (10 x 1 x 10 Tablets), picks brand over generic headline, and flags background brand ambiguity', () => {
      // Front panel of Primeclav-625 LB with generic composition headline above brand name
      const frontPanel = parseLocalOcrResult(
        makeRecognitionResult([
          makeImageResult([
            { text: '10 x 1 x 10 Tablets', top: 20, left: 400, height: 24 },
            { text: 'Rx', top: 60, left: 40, height: 22 },
            { text: 'Amoxycillin, Potassium Clavulanate &', top: 80, left: 60, height: 28 },
            { text: 'Lactic Acid Bacillus Tablets', top: 112, left: 60, height: 28 },
            { text: 'Primeclav-625® LB', top: 210, left: 80, height: 42 },
            { text: 'Curiton Life Sciences', top: 360, left: 100, height: 24 },
          ]),
        ]),
      );

      expect(frontPanel.medicineName?.value).toBe('Primeclav-625® LB');
      expect(frontPanel.packSize?.value).toMatchObject({
        quantity: 10,
        unit: 'TABLET',
        outerQuantity: 10,
        innerQuantity: 10,
        packHierarchy: '10 x 1 x 10 Tablets',
        displayText: '10 x 1 x 10 Tablets',
      });
      expect(frontPanel.dosageForm?.value.form).toBe('TABLET');

      // 2-tier pack size "10 x 10 Tablets" preserves outer & inner quantities
      const twoTier = parseLocalOcrResult(
        makeRecognitionResult([makeImageResult(['Dolo-650 Tablets', '10 x 10 Tablets'])]),
      );
      expect(twoTier.packSize?.value).toMatchObject({
        quantity: 10,
        outerQuantity: 10,
        innerQuantity: 10,
        displayText: '10 x 10 Tablets',
      });

      // Pure generic medicine (no brand printed) still extracts legitimate generic name
      const pureGeneric = parseLocalOcrResult(
        makeRecognitionResult([
          makeImageResult([
            'Cetirizine Oral Syrup',
            'Each 5 ml contains: Cetirizine 5 mg/5 ml',
            '100 ml',
          ]),
        ]),
      );
      expect(pureGeneric.medicineName?.value).toBe('Cetirizine Oral Syrup');
      expect(pureGeneric.packSize?.value).toMatchObject({ quantity: 100, unit: 'ML' });

      // Two equally prominent spatially separated unrelated brand names (background shelf box) -> ambiguous
      const bgAmbiguity = parseLocalOcrResult(
        makeRecognitionResult([
          makeImageResult([
            { text: 'Primeclav-625 Tablets', top: 80, left: 40, height: 34 },
            { text: 'Genred-200 Tablets', top: 320, left: 420, height: 34 },
            { text: 'Batch No. TB260451F', top: 500, left: 40, height: 22 },
          ]),
        ]),
      );
      expect(bgAmbiguity.medicineName).toBeNull();
      expect(bgAmbiguity.ambiguousFields).toEqual(
        expect.arrayContaining([expect.objectContaining({ field: 'medicineName' })]),
      );
    });

    it('25. matches Exp, Exp., Expiry, and Expiry Date labels without treating labels as date values and preserves unreadable date validation', () => {
      // Valid expiry date values across Exp, Exp., Expiry, and Expiry Date label variations
      const validCases: Array<{
        lines: string[];
        expectedNormalized: string;
        expectedPrecision: 'MONTH_YEAR' | 'FULL_DATE';
      }> = [
        { lines: ['TestMed 500 mg Tablet', 'Expiry: 12/2027'], expectedNormalized: '2027-12', expectedPrecision: 'MONTH_YEAR' },
        { lines: ['TestMed 500 mg Tablet', 'Expiry 08/2028'], expectedNormalized: '2028-08', expectedPrecision: 'MONTH_YEAR' },
        { lines: ['TestMed 500 mg Tablet', 'Expiry', '09/2027'], expectedNormalized: '2027-09', expectedPrecision: 'MONTH_YEAR' },
        { lines: ['TestMed 500 mg Tablet', 'Expiry Date: 06/2028'], expectedNormalized: '2028-06', expectedPrecision: 'MONTH_YEAR' },
        { lines: ['TestMed 500 mg Tablet', 'Expiry Date 15/08/2028'], expectedNormalized: '2028-08-15', expectedPrecision: 'FULL_DATE' },
        { lines: ['TestMed 500 mg Tablet', 'Expiry Date: Dec 2027'], expectedNormalized: '2027-12', expectedPrecision: 'MONTH_YEAR' },
        { lines: ['TestMed 500 mg Tablet', 'Expiry Date', '06/2028'], expectedNormalized: '2028-06', expectedPrecision: 'MONTH_YEAR' },
        { lines: ['TestMed 500 mg Tablet', 'Exp 11/2027'], expectedNormalized: '2027-11', expectedPrecision: 'MONTH_YEAR' },
        { lines: ['TestMed 500 mg Tablet', 'Exp: 02/2028'], expectedNormalized: '2028-02', expectedPrecision: 'MONTH_YEAR' },
        { lines: ['TestMed 500 mg Tablet', 'Exp. 07/2027'], expectedNormalized: '2027-07', expectedPrecision: 'MONTH_YEAR' },
        { lines: ['TestMed 500 mg Tablet', 'Exp.: 07/2027'], expectedNormalized: '2027-07', expectedPrecision: 'MONTH_YEAR' },
        { lines: ['TestMed 500 mg Tablet', 'Exp.07/2027'], expectedNormalized: '2027-07', expectedPrecision: 'MONTH_YEAR' },
        { lines: ['TestMed 500 mg Tablet', 'Exp. Date: Jul 2027'], expectedNormalized: '2027-07', expectedPrecision: 'MONTH_YEAR' },
        { lines: ['TestMed 500 mg Tablet', 'Exp.Date: 07/2027'], expectedNormalized: '2027-07', expectedPrecision: 'MONTH_YEAR' },
        { lines: ['TestMed 500 mg Tablet', 'Exp.', '07/2027'], expectedNormalized: '2027-07', expectedPrecision: 'MONTH_YEAR' },
      ];

      for (const tc of validCases) {
        const parsed = parseLocalOcrResult(
          makeRecognitionResult([makeImageResult(tc.lines)]),
        );
        expect(parsed.expiryDate?.value.normalized).toBe(tc.expectedNormalized);
        expect(parsed.expiryDate?.value.precision).toBe(tc.expectedPrecision);
        expect(parsed.validationErrors).toEqual([]);
      }

      // Date labels without a date value (and words starting with "Exp") must NEVER be parsed as date values
      const labelOnlyCases: string[][] = [
        ['TestMed 500 mg Tablet', 'Expiry Date'],
        ['TestMed 500 mg Tablet', 'Expiry Date:'],
        ['TestMed 500 mg Tablet', 'Expiry'],
        ['TestMed 500 mg Tablet', 'Exp. Date'],
        ['TestMed 500 mg Tablet', 'Batch No., Mfg. Date, Expiry Date &'],
        ['TestMed 500 mg Tablet', 'Expiry Date', 'Max. Retail Price ₹ 120.00'],
        ['TestMed 500 mg Tablet', 'Expiry Date', 'Mfg. Date: 01/2026'],
        ['TestMed 500 mg Tablet', 'Excipients q.s.', 'Expectorant 100 ml'],
      ];

      for (const lines of labelOnlyCases) {
        const parsed = parseLocalOcrResult(
          makeRecognitionResult([makeImageResult(lines)]),
        );
        expect(parsed.expiryDate).toBeNull();
        expect(parsed.validationErrors).toEqual([]);
      }

      // Unreadable / invalid expiry values must remain null and still emit validation errors
      const unreadableInline = parseLocalOcrResult(
        makeRecognitionResult([makeImageResult(['TestMed 500 mg Tablet', 'Expiry Date: XX/2028'])]),
      );
      expect(unreadableInline.expiryDate).toBeNull();
      expect(unreadableInline.validationErrors).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            field: 'expiryDate',
            code: 'UNRECOGNIZED_DATE_FORMAT',
            message: 'Unable to parse date value "XX/2028"',
          }),
        ]),
      );

      const unreadableNextLine = parseLocalOcrResult(
        makeRecognitionResult([makeImageResult(['TestMed 500 mg Tablet', 'Expiry Date', '??/2028'])]),
      );
      expect(unreadableNextLine.expiryDate).toBeNull();
      expect(unreadableNextLine.validationErrors).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            field: 'expiryDate',
            code: 'UNRECOGNIZED_DATE_FORMAT',
            message: 'Unable to parse date value "??/2028"',
          }),
        ]),
      );

      const invalidMonth = parseLocalOcrResult(
        makeRecognitionResult([makeImageResult(['TestMed 500 mg Tablet', 'Expiry Date: 13/2028'])]),
      );
      expect(invalidMonth.expiryDate).toBeNull();
      expect(invalidMonth.validationErrors).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            field: 'expiryDate',
            code: 'INVALID_CALENDAR_DATE',
          }),
        ]),
      );

      const unreadableExpDot = parseLocalOcrResult(
        makeRecognitionResult([makeImageResult(['TestMed 500 mg Tablet', 'Exp. AB CD'])]),
      );
      expect(unreadableExpDot.expiryDate).toBeNull();
      expect(unreadableExpDot.validationErrors).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            field: 'expiryDate',
            code: 'UNRECOGNIZED_DATE_FORMAT',
          }),
        ]),
      );
    });
  });
});
