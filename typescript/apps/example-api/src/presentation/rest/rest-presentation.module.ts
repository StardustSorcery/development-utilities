import {Module} from '@nestjs/common';
import {UseCaseModule} from '../../usecase/usecase.module.js';
import {TasksRestController} from './tasks-rest.controller.js';

@Module({
  imports: [UseCaseModule],
  controllers: [TasksRestController],
})
export class RestPresentationModule {}
