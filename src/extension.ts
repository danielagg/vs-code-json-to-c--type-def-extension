import * as vscode from 'vscode';
import { generate, GeneratorOptions, JsonSyntaxError } from './generator';

export function activate(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.commands.registerCommand('jsonToCSharp.generate', (uri?: vscode.Uri) => generateFor(uri)),
  );
}

export function deactivate(): void {}

async function generateFor(uri: vscode.Uri | undefined): Promise<void> {
  const target = uri ?? vscode.window.activeTextEditor?.document.uri;
  if (!target) {
    void vscode.window.showErrorMessage('Open or select a JSON file first.');
    return;
  }

  // openTextDocument returns the editor's buffer if the file is open, including unsaved edits.
  const document = await vscode.workspace.openTextDocument(target);
  const config = vscode.workspace.getConfiguration('jsonToCSharp', target);
  const options: Partial<GeneratorOptions> = {
    rootTypeName: config.get('rootTypeName'),
    namespace: config.get('namespace'),
    collectionType: config.get('collectionType'),
    fractionalNumberType: config.get('fractionalNumberType'),
    dateType: config.get('dateType'),
    detectDates: config.get('detectDates'),
    detectGuids: config.get('detectGuids'),
  };

  let code: string;
  try {
    code = generate(document.getText(), options).code;
  } catch (error) {
    if (error instanceof JsonSyntaxError) {
      const first = error.issues[0];
      const position = document.positionAt(first.offset);
      void vscode.window.showErrorMessage(
        `Not valid JSON (${first.message} at line ${position.line + 1}, column ${position.character + 1}).`,
      );
      return;
    }
    throw error;
  }

  // Unsaved JSON has no folder to write into: show the result in a new editor instead.
  if (target.scheme === 'untitled') {
    const doc = await vscode.workspace.openTextDocument({ language: 'csharp', content: code });
    await vscode.window.showTextDocument(doc);
    return;
  }

  const fileName = config.get<string>('outputFileName') || 'Types.cs';
  const output = vscode.Uri.joinPath(target, '..', fileName);

  if (await exists(output)) {
    const choice = await vscode.window.showWarningMessage(
      `${fileName} already exists next to ${basename(target)}. Overwrite it?`,
      { modal: true },
      'Overwrite',
    );
    if (choice !== 'Overwrite') return;
  }

  await vscode.workspace.fs.writeFile(output, Buffer.from(code, 'utf8'));
  await vscode.window.showTextDocument(output);
}

async function exists(uri: vscode.Uri): Promise<boolean> {
  try {
    await vscode.workspace.fs.stat(uri);
    return true;
  } catch {
    return false;
  }
}

function basename(uri: vscode.Uri): string {
  return uri.path.slice(uri.path.lastIndexOf('/') + 1);
}
