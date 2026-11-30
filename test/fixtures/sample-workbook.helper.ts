import ExcelJS from 'exceljs';
import * as fs from 'fs';
import * as path from 'path';

export interface SampleFixtureNames {
  campusName: string;
  facultyName: string;
  departmentName: string;
  programmeName: string;
  entryModeCode: string;
  entrySessionLabel: string;
  staffCategoryName: string;
}

export const DEFAULT_FIXTURE_NAMES: SampleFixtureNames = {
  campusName: 'Calabar Campus',
  facultyName: 'Faculty of Physical Sciences',
  departmentName: 'Computer Science',
  programmeName: 'B.Sc. Computer Science',
  entryModeCode: 'UTME',
  entrySessionLabel: '2026/2027',
  staffCategoryName: 'Permanent',
};

export async function buildSampleStaffWorkbook(
  names: SampleFixtureNames = DEFAULT_FIXTURE_NAMES,
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();

  // Sheet 1: NON_TEACHING + ACADEMIC mixed rows testing Rule 10 cleaning + errors
  const ws = wb.addWorksheet('STAFF');
  ws.addRow([
    'COMPUTER NO',
    'FIRST NAME',
    'OTHER NAMES',
    'SURNAME',
    'SURNAME, FIRSTNAME',
    'PHONE',
    'EMAIL',
    'SEX',
    'BLOOD GROUP',
    'DATE OF BIRTH',
    'STAFF TYPE',
    'CATEGORY',
    'CAMPUS',
    'FACULTY',
    'DEPARTMENT',
    'RANK',
    'DATE OF 1ST APPT',
    'CONFIRMATION DATE',
    'STATE',
    'LGA',
    'QUALIFICATIONS',
  ]);

  // Row 2: READY (completely clean)
  ws.addRow([
    'CT/001',
    'Grace',
    'Ene',
    'Bassey',
    '',
    '+2348031112222',
    'grace.bassey@unicross.edu.ng',
    'FEMALE',
    'O+',
    '1985-04-10',
    'ACADEMIC',
    names.staffCategoryName,
    names.campusName,
    names.facultyName,
    names.departmentName,
    'Lecturer I',
    '2015-09-01',
    '2017-09-01',
    'Cross River',
    'Calabar South',
    'Ph.D Computer Science 2018',
  ]);

  // Row 3: WARNING (serial 34151, phone 8064087437 missing 0, AKS -> Akwa Ibom, "  ABRAHAM.  ", "SNR. LECTURER.")
  ws.addRow([
    'CT/002',
    '  ABRAHAM.  ',
    '',
    '  OKON. ',
    '',
    8064087437,
    'abraham.okon@unicross.edu.ng',
    'M',
    'A+',
    34151,
    'ACADEMIC',
    names.staffCategoryName,
    names.campusName,
    names.facultyName,
    names.departmentName,
    'SNR. LECTURER.',
    ' 12 / 05 / 2014 ',
    '14 / 05 / 2016',
    'AKS',
    'Uyo',
    'Ph.D Parasitology 1999',
  ]);

  // Row 4: WARNING (SURNAME, FIRSTNAME split + serial 23195 + NON_TEACHING duplicated on sheet 2 + SNR LECTURER / alias)
  ws.addRow([
    'CT/003',
    '',
    '',
    '',
    'UDOH,  PETER  INKO.',
    '08052223344',
    'peter.udoh@unicross.edu.ng',
    'MALE',
    'B+',
    23195,
    'NON_TEACHING',
    names.staffCategoryName,
    names.campusName,
    names.facultyName,
    names.departmentName,
    'Chief Technologist',
    '1990-02-01',
    '1992-02-01',
    'CRS',
    'Calabar Municipal',
    'HND Science Lab Tech 1988',
  ]);

  // Row 5: WARNING ("SNR LECTURER" without dot + spaced dates)
  ws.addRow([
    'CT/004',
    'Ekaette',
    '',
    'Effiong',
    '',
    '+2348095556666',
    'ekaette.effiong@unicross.edu.ng',
    'FEMALE',
    'O-',
    '1980-06-15',
    'ACADEMIC',
    names.staffCategoryName,
    names.campusName,
    names.facultyName,
    names.departmentName,
    'SNR LECTURER',
    '2010-10-01',
    '',
    'Cross River',
    'Calabar South',
    'M.Sc Mathematics 2012',
  ]);

  // Row 6: ERROR (unmatched department + unmatched campus)
  ws.addRow([
    'CT/BAD/001',
    'Bad',
    '',
    'Row',
    '',
    '+2348039998888',
    'bad.row@unicross.edu.ng',
    'MALE',
    'O+',
    '1985-01-01',
    'ACADEMIC',
    names.staffCategoryName,
    'Atlantis Campus',
    names.facultyName,
    'Ghost Department',
    'Lecturer I',
    '2015-01-01',
    '',
    'Cross River',
    'Calabar South',
    '',
  ]);

  // Sheet 2: TECHNOOGIST sheet duplicating CT/003 already on sheet 1 (must be ignored!)
  const dupSheet = wb.addWorksheet('TECHNOOGIST');
  dupSheet.addRow([
    'COMPUTER NO',
    'FIRST NAME',
    'SURNAME',
    'STAFF TYPE',
    'CATEGORY',
    'CAMPUS',
    'FACULTY',
    'DEPARTMENT',
    'RANK',
  ]);
  dupSheet.addRow([
    'CT/003',
    'PETER',
    'UDOH',
    'NON_TEACHING',
    names.staffCategoryName,
    names.campusName,
    names.facultyName,
    names.departmentName,
    'Chief Technologist',
  ]);

  return Buffer.from(await wb.xlsx.writeBuffer());
}

export async function ensureSampleFixtureOnDisk(
  names: SampleFixtureNames = DEFAULT_FIXTURE_NAMES,
): Promise<string> {
  const targetPath = path.resolve(process.cwd(), 'test', 'fixtures', 'SAMPLE_DATA.xlsx');
  if (!fs.existsSync(targetPath)) {
    const buf = await buildSampleStaffWorkbook(names);
    await fs.promises.mkdir(path.dirname(targetPath), { recursive: true });
    await fs.promises.writeFile(targetPath, buf);
  }
  return targetPath;
}
