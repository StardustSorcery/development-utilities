import {Module} from '@nestjs/common';
import {TaskUseCase} from './task.usecase.js';

@Module({
  providers: [TaskUseCase],
  exports: [TaskUseCase],
})
export class UseCaseModule {}
