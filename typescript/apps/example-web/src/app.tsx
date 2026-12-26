import type {ReactElement} from 'react';
import {RuntimeStatusBar} from './components/runtime-status-bar.js';
import {TaskBoard} from './components/task-board.js';

/**
 * Root presentation shell for `@stardustsorcery/example-web`.
 */
export function App(): ReactElement {
  return (
    <div>
      <RuntimeStatusBar />
      <main>
        <TaskBoard />
      </main>
    </div>
  );
}
