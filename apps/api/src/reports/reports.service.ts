import { Injectable } from '@nestjs/common';
import { ReportRepository, IdentityError, processFile, type AuditContext } from '@metaexam/db';
import {
  idSchema,
  reportSettingsSchema,
  reportQuerySchema,
  reportFiltersSchema,
} from '@metaexam/contracts';
import { Runtime } from '../database/database.module';
import { parseRequest } from '../parse-request';
@Injectable()
export class ReportsService {
  private readonly repository: ReportRepository;
  private readonly exporting = new Set<string>();
  constructor(runtime: Runtime) {
    this.repository = new ReportRepository(runtime.db);
  }
  summary(actor: string, id: string, q: unknown) {
    return this.repository.summary(
      actor,
      parseRequest(idSchema, id),
      parseRequest(reportSettingsSchema, q).passPercent,
    );
  }
  list(actor: string, id: string, q: unknown) {
    return this.repository.list(
      actor,
      parseRequest(idSchema, id),
      parseRequest(reportQuerySchema, q),
    );
  }
  async export(actor: string, id: string, body: unknown, ctx: AuditContext) {
    const exam = parseRequest(idSchema, id),
      filters = parseRequest(reportFiltersSchema, body ?? {});
    if (this.exporting.size >= 2 || this.exporting.has(actor))
      throw new IdentityError('RESULT_EXPORT_BUSY', 429);
    this.exporting.add(actor);
    try {
      const data = await this.repository.prepare(actor, exam, filters);
      const bytes = Buffer.from(
        await processFile<Uint8Array>('results', Buffer.from(JSON.stringify(data))),
      );
      // Recheck ownership/roles after CPU work, before disclosing the generated workbook.
      await this.repository.authorizeDownload(actor, exam, data, ctx);
      return { bytes, filename: `MetaExam-results-${exam}.xlsx` };
    } finally {
      this.exporting.delete(actor);
    }
  }
}
