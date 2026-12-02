import { auditContext } from '../audit-context';
import {
  Module,
  Controller,
  Get,
  Post,
  Put,
  Body,
  Param,
  Req,
  Res,
  HttpCode,
} from '@nestjs/common';
import { CurrentUser as SignedInUser } from '@nestjs/authentication';
import { ExamAccessModule, ExamAccessPolicy } from '../exams/exam-access.module';
import { Can } from '@nestjs/authorization';
import type { FastifyRequest, FastifyReply } from 'fastify';
import type { CurrentUser } from '@metaexam/contracts';
import { AttemptsService } from './attempts.service';
@Controller('/api/v1')
@Can(ExamAccessPolicy, 'self')
class AttemptsController {
  constructor(private readonly service: AttemptsService) {}
  @Post('my-exams/:examId/start') @HttpCode(200) start(
    @SignedInUser() u: CurrentUser,
    @Param('examId') id: string,
    @Body() body: unknown,
    @Req() r: FastifyRequest,
  ) {
    return this.service.start(u.id, id, body, auditContext(r));
  }
  @Get('attempts/:id') detail(@SignedInUser() u: CurrentUser, @Param('id') id: string) {
    return this.service.detail(u.id, id);
  }
  @Get('attempts/:id/questions/:position') question(
    @SignedInUser() u: CurrentUser,
    @Param('id') id: string,
    @Param('position') p: string,
  ) {
    return this.service.question(u.id, id, p);
  }
  @Put('attempts/:id/questions/:position') save(
    @SignedInUser() u: CurrentUser,
    @Param('id') id: string,
    @Param('position') p: string,
    @Body() b: unknown,
  ) {
    return this.service.save(u.id, id, p, b);
  }
  @Put('attempts/:id/questions/:position/review-mark') reviewMark(
    @SignedInUser() u: CurrentUser,
    @Param('id') id: string,
    @Param('position') p: string,
    @Body() b: unknown,
    @Req() r: FastifyRequest,
  ) {
    return this.service.reviewMark(u.id, id, p, b, auditContext(r));
  }
  @Post('attempts/:id/submit') @HttpCode(200) submit(
    @SignedInUser() u: CurrentUser,
    @Param('id') id: string,
    @Body() b: unknown,
    @Req() r: FastifyRequest,
  ) {
    return this.service.submit(u.id, id, b, auditContext(r));
  }
  @Get('attempts/:id/images/:file') async image(
    @SignedInUser() u: CurrentUser,
    @Param('id') id: string,
    @Param('file') file: string,
    @Res() reply: FastifyReply,
  ) {
    const bytes = await this.service.image(u.id, id, file);
    return reply.type('image/png').header('Cache-Control', 'no-store').send(bytes);
  }
}
@Module({
  imports: [ExamAccessModule],
  controllers: [AttemptsController],
  providers: [AttemptsService],
})
export class AttemptsModule {}
