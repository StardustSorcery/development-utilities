import 'reflect-metadata';
import {startNestApp} from '@stardustsorcery/nestjs-lib-appcore';
import {AppModule} from './app.module.js';

void startNestApp(AppModule);
