import path from 'node:path';

import { EmailResourceLoader, type EmailTemplateLocation, type EmailTemplateModule } from '@travetto/email';
import { PackageUtil } from '@travetto/manifest';
import { RuntimeIndex } from '@travetto/runtime';

import type { JSXElement } from '../support/jsx-runtime.ts';
import { Html } from './render/html.ts';
import { Markdown } from './render/markdown.ts';
import { InkyRenderer } from './render/renderer.ts';
import { Subject } from './render/subject.ts';

export async function prepare(node: JSXElement, location: EmailTemplateLocation): Promise<EmailTemplateModule> {
  const ctx = {
    ...location,
    loader: new EmailResourceLoader(location.module, [
      path.dirname(
        PackageUtil.resolveImport('foundation-emails/scss/_global.scss', RuntimeIndex.getModule('@travetto/email-inky')?.sourcePath)
      )
    ])
  };
  return {
    loader: ctx.loader,
    globalStyles: `
  @use 'email/inky.variables';
  @use '_global';
  @use 'foundation-emails';
  `,
    html: () => InkyRenderer.render(node, Html, ctx),
    text: () => InkyRenderer.render(node, Markdown, ctx),
    subject: () => InkyRenderer.render(node, Subject, ctx)
  };
}
