import type { Readable } from 'node:stream';

import { createTransport, getTestMessageUrl, type Transporter, type Transport as TransportType } from 'nodemailer';
import type { Options as JSONOptions } from 'nodemailer/lib/json-transport';
import type { Options as SendmailOptions } from 'nodemailer/lib/sendmail-transport';
import type { Options as SESOptions } from 'nodemailer/lib/ses-transport';
import type { Options as SMTPOptions, SentMessageInfo as SMTPSentMessageInfo } from 'nodemailer/lib/smtp-transport';

import type { EmailOptions, MailTransport, SentEmail } from '@travetto/email';
import { BinaryUtil, CodecUtil, castTo } from '@travetto/runtime';

export { getTestMessageUrl };

type Transport = TransportType | JSONOptions | SMTPOptions | SESOptions | SendmailOptions;

/**
 * Nodemailer transport, takes in a transport factory as the input
 */
export class NodemailerTransport implements MailTransport {
  #transport: Transporter<SMTPSentMessageInfo>;

  /**
   * Enforce attachment content is a buffer or stream, converting from string or binary array if needed
   */
  #enforceAttachmentContent(message: EmailOptions): EmailOptions<Readable | Buffer> {
    for (const attachment of message.attachments ?? []) {
      if (attachment.content) {
        if (typeof attachment.content === 'string') {
          attachment.content = CodecUtil.fromUTF8String(attachment.content);
        } else if (BinaryUtil.isBinaryArray(attachment.content)) {
          attachment.content = BinaryUtil.binaryArrayToUint8Array(attachment.content);
        } else {
          attachment.content = BinaryUtil.toReadable(attachment.content);
        }
      }
    }
    return castTo(message);
  }

  /**
   * Force content into alternative slots
   */
  #forceContentToAlternative(message: EmailOptions): EmailOptions {
    for (const [key, mime] of [
      ['text', 'text/plain'],
      ['html', 'text/html']
    ] as const) {
      if (message[key]) {
        (message.alternatives ??= []).push({
          content: message[key],
          contentDisposition: 'inline',
          contentTransferEncoding: '7bit',
          contentType: `${mime}; charset=utf-8`
        });
        delete message[key];
      }
    }

    return message;
  }

  constructor(transportFactory: Transport) {
    this.#transport = createTransport(transportFactory);
  }

  async send<S extends SentEmail = SentEmail>(mail: EmailOptions): Promise<S> {
    const forced = this.#enforceAttachmentContent(this.#forceContentToAlternative(mail));

    const response = await this.#transport.sendMail({
      ...forced,
      attachments: forced.attachments?.map(item => ({
        ...item,
        path: item.path?.toString()
      })),
      alternatives: forced.alternatives?.map(item => ({
        ...item,
        path: item.path?.toString()
      }))
    });

    if (response.rejected?.length) {
      console.error('Unable to send emails', { recipientCount: response.rejected?.length });
    }

    return castTo(response);
  }
}
