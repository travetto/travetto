import { Injectable } from '@travetto/di';
import { RuntimeResources, type UnknownRecord } from '@travetto/runtime';

import type { MailInterpolator } from './template.ts';
import type { MailTransport } from './transport.ts';
import type { EmailCompiled, EmailOptions, SentEmail } from './types.ts';
import { MailUtil } from './util.ts';

type MessageWithoutBody = Omit<EmailOptions, keyof EmailCompiled>;

/**
 * Email service for sending and templating emails
 */
@Injectable()
export class MailService {
  #compiled = new Map<string, EmailCompiled>();
  #transport: MailTransport;
  #interpolator: MailInterpolator;
  #cacheResults = true;

  constructor(transport: MailTransport, interpolator: MailInterpolator) {
    this.#interpolator = interpolator;
    this.#transport = transport;
  }

  setCacheState(active: boolean): void {
    this.#cacheResults = active;
  }

  /**
   * Get compiled content by key
   */
  async getCompiled(key: string): Promise<EmailCompiled> {
    if (!this.#compiled.has(key)) {
      const [html, text, subject] = await Promise.all(
        [
          RuntimeResources.readUTF8(`${key}.compiled.html`),
          RuntimeResources.readUTF8(`${key}.compiled.text`),
          RuntimeResources.readUTF8(`${key}.compiled.subject`)
        ].map(file => file.then(MailUtil.purgeBrand))
      );
      const compiled = { html, text, subject };
      if (this.#cacheResults) {
        this.#compiled.set(key, compiled);
      }
      return compiled;
    }
    return this.#compiled.get(key)!;
  }

  /**
   * Build message from key/context
   * @param keyOrMessage
   * @param ctx
   * @returns
   */
  async renderMessage(keyOrMessage: string | EmailCompiled | EmailOptions, ctx: UnknownRecord): Promise<EmailCompiled> {
    const template = typeof keyOrMessage === 'string' ? await this.getCompiled(keyOrMessage) : keyOrMessage;

    const [html, text, subject] = await Promise.all([
      this.#interpolator.render(template.html, ctx),
      this.#interpolator.render(template.text ?? '', ctx),
      this.#interpolator.render(template.subject, ctx)
    ]);

    return { html, text, subject };
  }

  /**
   * Send a single message
   */
  async send<S extends SentEmail = SentEmail>(
    message: Pick<EmailOptions, 'to' | 'from' | 'replyTo'>,
    key: string,
    ctx?: UnknownRecord,
    base?: MessageWithoutBody
  ): Promise<S>;
  async send<S extends SentEmail = SentEmail>(message: EmailOptions): Promise<S>;
  async send<S extends SentEmail = SentEmail>(
    message: EmailOptions | Pick<EmailOptions, 'to' | 'from' | 'replyTo'>,
    key?: string,
    ctx?: UnknownRecord,
    base?: MessageWithoutBody
  ): Promise<S> {
    const keyOrMessage = key ?? ('html' in message ? message : '') ?? '';
    const context = ctx ?? ('context' in message ? message.context : {}) ?? {};
    const compiled = await this.renderMessage(keyOrMessage, context);

    const final = { ...base, ...message, ...compiled, context };

    // Extract images
    if (compiled.html) {
      const { html, attachments } = await MailUtil.extractImageAttachments(compiled.html);
      final.html = html;
      final.attachments = [...attachments, ...(final.attachments ?? [])];
    }

    // Disable threading if desired, provide a unique message id and a unique reply-to
    if ('disableThreading' in message && message.disableThreading) {
      const id = MailUtil.buildUniqueMessageId(message);
      final.headers = {
        'In-Reply-To': id,
        References: id,
        'X-Message-Id': id,
        ...final.headers
      };
    }

    return this.#transport.send<S>(final);
  }

  /**
   * Send multiple messages.
   */
  async sendAll<S extends SentEmail = SentEmail>(messages: EmailOptions[], base: Partial<EmailOptions> = {}): Promise<S[]> {
    return Promise.all(
      messages.map(message =>
        this.send<S>({
          ...base,
          ...message,
          ...(message.context || base.context
            ? {
                context: {
                  ...(base.context || {}),
                  ...(message.context || {})
                }
              }
            : {})
        })
      )
    );
  }
}
