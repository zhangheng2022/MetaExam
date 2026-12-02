import { Injectable } from '@nestjs/common';
import { QuestionRepository, type AuditContext } from '@metaexam/db';
import {
  idSchema,
  lifecycleActionSchema,
  questionBatchSchema,
  bankCreateSchema,
  bankEditSchema,
  bankQuerySchema,
  questionQuerySchema,
  questionInputSchema,
  questionEditSchema,
  archiveQuestionSchema,
} from '@metaexam/contracts';
import { Runtime } from '../database/database.module';
import { AuditService } from '../auth/audit.module';
import { parseRequest } from '../parse-request';
@Injectable()
export class QuestionsService {
  private readonly repository: QuestionRepository;
  constructor(
    runtime: Runtime,
    private readonly audit: AuditService,
  ) {
    this.repository = new QuestionRepository(runtime.db);
  }
  changeBank(actor: string, id: string, body: unknown, ctx: AuditContext) {
    return this.audit.onFailure('question-bank.lifecycle', actor, ctx, () =>
      this.repository.changeBank(
        actor,
        parseRequest(idSchema, id),
        parseRequest(lifecycleActionSchema, body),
        ctx,
      ),
    );
  }
  changeQuestions(actor: string, bank: string, body: unknown, ctx: AuditContext) {
    return this.audit.onFailure('question.lifecycle', actor, ctx, () =>
      this.repository.changeQuestions(
        actor,
        parseRequest(idSchema, bank),
        parseRequest(questionBatchSchema, body),
        ctx,
      ),
    );
  }
  courses(actor: string, q: unknown) {
    return this.repository.courses(actor, parseRequest(bankQuerySchema, q));
  }
  banks(actor: string, q: unknown) {
    return this.repository.banks(actor, parseRequest(bankQuerySchema, q));
  }
  bank(actor: string, id: string) {
    return this.repository.getBank(actor, parseRequest(idSchema, id));
  }
  suggestions(actor: string, bank: string) {
    return this.repository.suggestions(actor, parseRequest(idSchema, bank));
  }
  createBank(actor: string, body: unknown, c: AuditContext) {
    return this.audit.onFailure('question-bank.create', actor, c, () =>
      this.repository.createBank(actor, parseRequest(bankCreateSchema, body), c),
    );
  }
  editBank(actor: string, id: string, body: unknown, c: AuditContext) {
    return this.audit.onFailure('question-bank.update', actor, c, () =>
      this.repository.editBank(
        actor,
        parseRequest(idSchema, id),
        parseRequest(bankEditSchema, body),
        c,
      ),
    );
  }
  list(actor: string, bank: string, q: unknown) {
    return this.repository.list(
      actor,
      parseRequest(idSchema, bank),
      parseRequest(questionQuerySchema, q),
    );
  }
  detail(actor: string, bank: string, id: string) {
    return this.repository.detail(actor, parseRequest(idSchema, bank), parseRequest(idSchema, id));
  }
  versions(actor: string, bank: string, id: string, q: unknown) {
    return this.repository.versions(
      actor,
      parseRequest(idSchema, bank),
      parseRequest(idSchema, id),
      parseRequest(questionQuerySchema, q),
    );
  }
  create(actor: string, bank: string, body: unknown, c: AuditContext) {
    return this.audit.onFailure('question.create', actor, c, () =>
      this.repository.save(
        actor,
        parseRequest(idSchema, bank),
        parseRequest(questionInputSchema, body),
        c,
      ),
    );
  }
  edit(actor: string, bank: string, id: string, body: unknown, c: AuditContext) {
    return this.audit.onFailure('question.update', actor, c, () => {
      const input = parseRequest(questionEditSchema, body);
      return this.repository.save(actor, parseRequest(idSchema, bank), input.question, c, {
        id: parseRequest(idSchema, id),
        revision: input.revision,
      });
    });
  }
  archive(actor: string, bank: string, id: string, body: unknown, c: AuditContext) {
    return this.audit.onFailure('question.archive', actor, c, () =>
      this.repository.archive(
        actor,
        parseRequest(idSchema, bank),
        parseRequest(idSchema, id),
        parseRequest(archiveQuestionSchema, body),
        c,
      ),
    );
  }
}
