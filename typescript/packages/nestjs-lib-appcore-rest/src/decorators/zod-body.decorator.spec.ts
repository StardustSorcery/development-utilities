import 'reflect-metadata';
import {Controller, Post} from '@nestjs/common';
import {Test} from '@nestjs/testing';
import request from 'supertest';
import {z} from 'zod';
import {setupSwagger} from '../swagger/setup-swagger.js';
import {ZodBody} from './zod-body.decorator.js';

const createNoteSchema = z.object({
  title: z.string().trim().min(2).describe('Note title'),
});

@Controller('notes')
class NotesBodyTestController {
  @Post()
  create(
    @ZodBody(createNoteSchema, {
      description: 'Note creation payload',
      errorMessage: 'Invalid note body',
    })
    body: z.output<typeof createNoteSchema>,
  ) {
    return {title: body.title};
  }
}

describe('ZodBody decorator', () => {
  it('validates and parses request body at runtime and registers OpenAPI requestBody + 400 response', async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [NotesBodyTestController],
    }).compile();

    const app = moduleRef.createNestApplication();
    const document = setupSwagger(app, {title: 'ZodBody Spec API'});
    await app.init();
    const httpServer = app.getHttpServer() as Parameters<typeof request>[0];

    try {
      const createdRes = await request(httpServer)
        .post('/notes')
        .send({title: '  Hello  '})
        .expect(201);
      expect(createdRes.body).toEqual({title: 'Hello'});

      const badRes = await request(httpServer)
        .post('/notes')
        .send({title: 'x'})
        .expect(400);
      expect(badRes.body).toMatchObject({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Invalid note body',
      });

      const postOp = document.paths['/notes']?.post;
      expect(postOp?.requestBody).toMatchObject({
        required: true,
        description: 'Note creation payload',
      });
      expect(postOp?.responses['400']).toMatchObject({
        description: 'Validation failed',
      });
    } finally {
      await app.close();
    }
  });
});
