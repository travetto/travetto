import type { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';

import { type BinaryArray, BinaryUtil, CodecUtil } from '@travetto/runtime';
import { castTo } from '@travetto/runtime';
import { WebBodyUtil, WebCommonUtil, WebRequest, WebResponse } from '@travetto/web';

export class AwsLambdaWebUtil {
  /**
   * Create a request from an api gateway event
   */
  static toWebRequest(event: APIGatewayProxyEvent): WebRequest {
    // Build request
    const body = !event.body
      ? undefined
      : event.isBase64Encoded
        ? CodecUtil.fromBase64String(event.body)
        : CodecUtil.fromUTF8String(event.body);

    const httpQuery: Record<string, string | string[] | undefined> = { ...event.queryStringParameters };
    for (const [key, values] of Object.entries(event.multiValueQueryStringParameters ?? {})) {
      if (values && values.length > 1) {
        httpQuery[key] = values;
      }
    }

    return new WebRequest({
      context: {
        connection: {
          httpProtocol: 'http',
          ip: event.requestContext.identity?.sourceIp
        },
        httpMethod: castTo(event.httpMethod.toUpperCase()),
        httpQuery,
        pathParams: {},
        path: event.path
      },
      headers: { ...event.headers, ...event.multiValueHeaders },
      body: WebBodyUtil.markRawBinary(body)
    });
  }

  /**
   * Create an API Gateway result from a web response
   */
  static async toLambdaResult(response: WebResponse, base64Encoded: boolean = false): Promise<APIGatewayProxyResult> {
    const binaryResponse = new WebResponse({
      context: response.context,
      ...WebBodyUtil.toBinaryMessage(response)
    });
    const output: BinaryArray = binaryResponse.body ? await BinaryUtil.toBinaryArray(binaryResponse.body) : BinaryUtil.makeBinaryArray(0);

    const isBase64Encoded = !!output.byteLength && base64Encoded;
    const headers: Record<string, string> = {};
    const multiValueHeaders: Record<string, string[]> = {};

    binaryResponse.headers.forEach((value, key) => {
      if (key === 'set-cookie') {
        (multiValueHeaders[key] ??= []).push(value);
      } else {
        headers[key] = value;
      }
    });

    return {
      statusCode: WebCommonUtil.getStatusCode(binaryResponse),
      isBase64Encoded,
      body: isBase64Encoded ? CodecUtil.toBase64String(output) : CodecUtil.toUTF8String(output),
      headers,
      multiValueHeaders
    };
  }
}
