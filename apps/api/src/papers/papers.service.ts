import { Injectable } from '@nestjs/common';
import { PaperRepository, type AuditContext } from '@metaexam/db';
import {
  idSchema,
  lifecycleActionSchema,
  paperCreateSchema,
  paperSaveSchema,
  paperQuerySchema,
  paperCandidateSchema,
  paperDrawSchema,
  paperRevisionSchema,
  paperCopySchema,
} from '@metaexam/contracts';
import { Runtime } from '../database/database.module';
import { AuditService } from '../auth/audit.module';
import { parseRequest } from '../parse-request';
@Injectable()
export class PapersService {
  private readonly repository: PaperRepository;
  constructor(
    runtime: Runtime,
    private readonly audit: AuditService,
  ) {
    this.repository = new PaperRepository(runtime.db);
  }
  lifecycle(actor: string, id: string, body: unknown, ctx: AuditContext) {
    return this.audit.onFailure('paper.write', actor, ctx, () =>
      this.repository.lifecycle(
        actor,
        parseRequest(idSchema, id),
        parseRequest(lifecycleActionSchema, body),
        ctx,
      ),
    );
  }
  list(actor: string, query: unknown) {
    return this.repository.list(actor, parseRequest(paperQuerySchema, query));
  }
  detail(actor: string, id: string) {
    return this.repository.detail(actor, parseRequest(idSchema, id));
  }
  candidates(actor: string, id: string, query: unknown) {
    return this.repository.candidates(
      actor,
      parseRequest(idSchema, id),
      parseRequest(paperCandidateSchema, query),
    );
  }
  previewCandidate(actor: string, id: string, version: string) {
    return this.repository.previewCandidate(
      actor,
      parseRequest(idSchema, id),
      parseRequest(idSchema, version),
    );
  }
  create(actor: string, body: unknown, ctx: AuditContext) {
    return this.audit.onFailure('paper.write', actor, ctx, () =>
      this.repository.create(actor, parseRequest(paperCreateSchema, body), ctx),
    );
  }
  save(actor: string, id: string, body: unknown, ctx: AuditContext) {
    return this.audit.onFailure('paper.write', actor, ctx, () =>
      this.repository.save(
        actor,
        parseRequest(idSchema, id),
        parseRequest(paperSaveSchema, body),
        ctx,
      ),
    );
  }
  draw(actor: string, id: string, body: unknown, ctx: AuditContext) {
    return this.audit.onFailure('paper.write', actor, ctx, () =>
      this.repository.draw(
        actor,
        parseRequest(idSchema, id),
        parseRequest(paperDrawSchema, body),
        ctx,
      ),
    );
  }
  freeze(actor: string, id: string, body: unknown, ctx: AuditContext) {
    return this.audit.onFailure('paper.write', actor, ctx, () =>
      this.repository.freeze(
        actor,
        parseRequest(idSchema, id),
        parseRequest(paperRevisionSchema, body).revision,
        ctx,
      ),
    );
  }
  copy(actor: string, id: string, body: unknown, ctx: AuditContext) {
    return this.audit.onFailure('paper.write', actor, ctx, () =>
      this.repository.copy(
        actor,
        parseRequest(idSchema, id),
        parseRequest(paperCopySchema, body).name,
        ctx,
      ),
    );
  }
}
