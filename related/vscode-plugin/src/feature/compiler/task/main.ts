import * as vscode from 'vscode';

import { ActivateOn } from '../../../core/activation.ts';
import { Workspace } from '../../../core/workspace.ts';
import { BaseFeature } from '../../base.ts';

type TravettoTaskDefinition = vscode.TaskDefinition & {
  command: string;
};

/**
 * Provides built-in VS Code build/watch tasks for trvc
 */
@ActivateOn({ module: '@travetto/compiler', command: 'trvc', alwaysActivate: true })
export class CompilerTaskFeature extends BaseFeature {
  #buildTask(definition: TravettoTaskDefinition): vscode.Task {
    const command = Workspace.workspaceIndex.resolvePackageCommand('trvc');
    const isWatch = definition.command === 'watch';
    const task = new vscode.Task(
      definition,
      Workspace.folder,
      definition.command,
      'travetto',
      new vscode.ShellExecution('node', [command, definition.command], { cwd: Workspace.path }),
      isWatch ? '$tsc-watch' : '$tsc'
    );
    task.group = vscode.TaskGroup.Build;
    task.isBackground = isWatch;
    return task;
  }

  activate(context: vscode.ExtensionContext): void {
    const provider = vscode.tasks.registerTaskProvider('travetto', {
      provideTasks: () => [
        this.#buildTask({ type: 'travetto', command: 'watch' }),
        this.#buildTask({ type: 'travetto', command: 'build' })
      ],
      resolveTask: task => {
        const command = task.definition.command;
        return typeof command === 'string' ? this.#buildTask({ type: 'travetto', command }) : undefined;
      }
    });
    context.subscriptions.push(provider);
  }
}
