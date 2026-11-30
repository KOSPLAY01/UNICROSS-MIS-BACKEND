import { BadRequestException, Injectable } from '@nestjs/common';
import ExcelJS from 'exceljs';
import { PrismaService } from '../prisma/prisma.service';
import { GuardianRelationship, MaritalStatus, Sex, StaffType } from '../generated/prisma/client';
import { BLOOD_GROUP_LABELS } from '../records/blood-group.util';
import {
  STAFF_TEMPLATE_COLUMNS,
  STUDENT_TEMPLATE_COLUMNS,
  TemplateColumnDef,
} from './import-schema.util';

function colIndexToLetter(col1Based: number): string {
  let n = col1Based;
  let s = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

@Injectable()
export class ImportTemplateService {
  constructor(private readonly prisma: PrismaService) {}

  async generateTemplate(typeParam: string): Promise<{ filename: string; buffer: Buffer }> {
    const normalizedType = typeParam.trim().toLowerCase();
    if (normalizedType !== 'students' && normalizedType !== 'staff') {
      throw new BadRequestException('Template type must be "students" or "staff"');
    }

    const isStudents = normalizedType === 'students';
    const columns: TemplateColumnDef[] = isStudents
      ? STUDENT_TEMPLATE_COLUMNS
      : STAFF_TEMPLATE_COLUMNS;

    const [
      campuses,
      faculties,
      departments,
      programmes,
      entryModes,
      sessions,
      ranks,
      staffCategories,
      states,
    ] = await Promise.all([
      this.prisma.campus.findMany({ where: { isActive: true }, orderBy: { name: 'asc' } }),
      this.prisma.orgUnit.findMany({
        where: { type: 'FACULTY', isActive: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.orgUnit.findMany({
        where: { type: 'DEPARTMENT', isActive: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.programme.findMany({ where: { isActive: true }, orderBy: { name: 'asc' } }),
      this.prisma.entryMode.findMany({ where: { isActive: true }, orderBy: { name: 'asc' } }),
      this.prisma.academicSession.findMany({
        where: { isActive: true },
        orderBy: { startYear: 'desc' },
      }),
      this.prisma.rank.findMany({ where: { isActive: true }, orderBy: { name: 'asc' } }),
      this.prisma.staffCategory.findMany({ where: { isActive: true }, orderBy: { name: 'asc' } }),
      this.prisma.state.findMany({ orderBy: { name: 'asc' } }),
    ]);

    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'UNICROSS MIS';
    workbook.created = new Date();

    const dataSheet = workbook.addWorksheet(isStudents ? 'Students' : 'Staff', {
      views: [{ state: 'frozen', ySplit: 1 }],
    });

    dataSheet.columns = columns.map((c) => ({
      header: c.header,
      key: c.key,
      width: c.width,
    }));

    const headerRow = dataSheet.getRow(1);
    headerRow.font = { bold: true };
    headerRow.commit();

    // Lists reference sheet (used by Excel data-validation formulas)
    const listsSheet = workbook.addWorksheet('Lists');
    const enumLists: Record<string, string[]> = {
      sex: Object.values(Sex),
      maritalStatus: Object.values(MaritalStatus),
      bloodGroup: [...BLOOD_GROUP_LABELS],
      guardianRelationship: Object.values(GuardianRelationship),
      staffType: Object.values(StaffType),
      campuses: campuses.map((c) => c.name),
      faculties: faculties.map((f) => f.name),
      departments: departments.map((d) => d.name),
      programmes: programmes.map((p) => p.name),
      entryModes: entryModes.map((e) => e.code),
      sessions: sessions.map((s) => s.label),
      ranks: ranks.map((r) => r.name),
      staffCategories: staffCategories.map((c) => c.name),
      states: states.map((s) => s.name),
    };

    const listKeys = Object.keys(enumLists);
    const listRanges = new Map<string, string>();
    listKeys.forEach((key, idx) => {
      const colNumber = idx + 1;
      const colLetter = colIndexToLetter(colNumber);
      listsSheet.getCell(1, colNumber).value = key;
      listsSheet.getCell(1, colNumber).font = { bold: true };
      const items = enumLists[key];
      items.forEach((val, itemIdx) => {
        listsSheet.getCell(itemIdx + 2, colNumber).value = val;
      });
      if (items.length > 0) {
        listRanges.set(key, `Lists!$${colLetter}$2:$${colLetter}$${items.length + 1}`);
      }
    });

    // Apply Excel dropdown validations to rows 2..500
    columns.forEach((col, idx) => {
      if (!col.validationKey) return;
      const inlineEnums: Record<string, string> = {
        sex: `"${enumLists.sex.join(',')}"`,
        maritalStatus: `"${enumLists.maritalStatus.join(',')}"`,
        bloodGroup: `"${enumLists.bloodGroup.join(',')}"`,
        guardianRelationship: `"${enumLists.guardianRelationship.join(',')}"`,
        staffType: `"${enumLists.staffType.join(',')}"`,
      };
      const formula = inlineEnums[col.validationKey] ?? listRanges.get(col.validationKey);
      if (!formula) return;

      const colLetter = colIndexToLetter(idx + 1);
      for (let rowIdx = 2; rowIdx <= 200; rowIdx += 1) {
        dataSheet.getCell(`${colLetter}${rowIdx}`).dataValidation = {
          type: 'list',
          allowBlank: true,
          formulae: [formula],
          showErrorMessage: true,
          errorTitle: 'Invalid selection',
          error: `Select a valid ${col.header} from the dropdown list.`,
        };
      }
    });

    // Instructions sheet
    const instructionsSheet = workbook.addWorksheet('Instructions');
    instructionsSheet.columns = [
      { header: 'Column', key: 'header', width: 24 },
      { header: 'Required', key: 'required', width: 12 },
      { header: 'Notes', key: 'notes', width: 65 },
    ];
    instructionsSheet.getRow(1).font = { bold: true };
    instructionsSheet.addRow({
      header: 'GENERAL RULES',
      required: 'YES',
      notes:
        'Keep row 1 as the exact column header row. Do not merge cells. Use ISO dates (YYYY-MM-DD) or standard DD/MM/YYYY.',
    });
    for (const col of columns) {
      instructionsSheet.addRow({
        header: col.header,
        required: col.required ? 'YES' : 'NO',
        notes: col.notes,
      });
    }

    const rawBuffer = await workbook.xlsx.writeBuffer();
    return {
      filename: isStudents
        ? 'unicross-students-import-template.xlsx'
        : 'unicross-staff-import-template.xlsx',
      buffer: Buffer.from(rawBuffer),
    };
  }
}
