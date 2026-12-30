import * as vscode from 'vscode';

import { getManifestContext, PackageUtil, path } from '@travetto/manifest';
import { Runtime, RuntimeIndex } from '@travetto/runtime';

import { ActivationManager } from './core/activation.ts';
import { Log } from './core/log.ts';
import { Workspace } from './core/workspace.ts';

const logger = new Log('extension');

function isTravettoPackage(root: string): boolean {
  try {
    const packageJson = PackageUtil.readPackage(root);
    return (
      !!packageJson.travetto ||
      Object.keys(packageJson.dependencies ?? {}).some(name => name.startsWith('@travetto/')) ||
      Object.keys(packageJson.devDependencies ?? {}).some(name => name.startsWith('@travetto/'))
    );
  } catch {
    return false;
  }
}

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const [folder] = vscode.workspace.workspaceFolders ?? [];
  if (!folder) {
    return;
  }

  const isTravetto = isTravettoPackage(folder.uri.fsPath);
  await vscode.commands.executeCommand('setContext', 'travetto', isTravetto);
  if (!isTravetto) {
    logger.info('Skipping travetto plugin initialization; not a Travetto project', path.join(folder.uri.fsPath, 'package.json'));
    return;
  }

  const ctx = await getManifestContext(folder.uri.fsPath);
  console.log('Initializing travetto plugin at', folder.uri.fsPath, ctx.workspace.path);
  await Workspace.init(context, ctx, folder);

  for (const ext of RuntimeIndex.find({ file: file => /.*\/feature.*?\/main[.]/.test(file.moduleFile) })) {
    console.log('Initializing travetto plugin', 'importing', ext.import);
    await Runtime.importFrom(ext.import);
  }

  await ActivationManager.activate(context);
}

export function deactivate(): Promise<void> {
  return ActivationManager.deactivate();
}
