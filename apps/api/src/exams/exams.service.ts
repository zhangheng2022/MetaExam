import { Injectable } from '@nestjs/common';
import { ExamRepository, type AuditContext } from '@metaexam/db';
import {
  idSchema,
  lifecycleActionSchema,
  examInputSchema,
  examSaveSchema,
  examQuerySchema,
  examChoiceSchema,
  examRevisionSchema,
  examCancelSchema,
} from '@metaexam/contracts';
import { Runtime } from '../database/database.module';
import { AuditService } from '../auth/audit.module';
import { parseRequest } from '../parse-request';
@Injectable()
export class ExamsService {
  private readonly repository: ExamRepository;
  constructor(
    runtime: Runtime,
    private readonly audit: AuditService,
  ) {
    this.repository = new ExamRepository(runtime.db);
  }
  lifecycle(actor: string, id: string, body: unknown, ctx: AuditContext) {
    return this.audit.onFailure('exam.write', actor, ctx, () =>
      this.repository.lifecycle(
        actor,
        parseRequest(idSchema, id),
        parseRequest(lifecycleActionSchema, body),
        ctx,
      ),
    );
  }
  list(actor: string, q: unknown) {
    return this.repository.list(actor, parseRequest(examQuerySchema, q));
  }
  mine(actor: string, q: unknown) {
    return this.repository.mine(actor, parseRequest(examQuerySchema, q));
  }
  choices(actor: string, kind: 'papers' | 'classes', q: unknown) {
    return this.repository.choices(actor, kind, parseRequest(examChoiceSchema, q));
  }
  detail(actor: string, id: string) {
    return this.repository.detail(actor, parseRequest(idSchema, id));
  }
  progress(actor: string, id: string) {
    return this.repository.progress(actor, parseRequest(idSchema, id));
  }
  roster(actor: string, id: string, q: unknown) {
    return this.repository.roster(
      actor,
      parseRequest(idSchema, id),
      parseRequest(examQuerySchema, q),
    );
  }
  create(actor: string, b: unknown, ctx: AuditContext) {
    return this.audit.onFailure('exam.write', actor, ctx, () =>
      this.repository.create(actor, parseRequest(examInputSchema, b), ctx),
    );
  }
  save(actor: string, id: string, b: unknown, ctx: AuditContext) {
    return this.audit.onFailure('exam.write', actor, ctx, () =>
      this.repository.save(actor, parseRequest(idSchema, id), parseRequest(examSaveSchema, b), ctx),
    );
  }
  publish(actor: string, id: string, b: unknown, ctx: AuditContext) {
    return this.audit.onFailure('exam.write', actor, ctx, () =>
      this.repository.publish(
        actor,
        parseRequest(idSchema, id),
        parseRequest(examRevisionSchema, b).revision,
        ctx,
      ),
    );
  }
  cancel(actor: string, id: string, b: unknown, ctx: AuditContext) {
    return this.audit.onFailure('exam.write', actor, ctx, () => {
      const input = parseRequest(examCancelSchema, b);
      return this.repository.cancel(
        actor,
        parseRequest(idSchema, id),
        input.revision,
        input.reason,
        ctx,
      );
    });
  }
}
