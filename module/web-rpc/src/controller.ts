import { Inject } from '@travetto/di';
import { type Any, JSONUtil, RuntimeError } from '@travetto/runtime';
import { IsPrivate } from '@travetto/schema';
import {
  Body,
  BodyInterceptor,
  Controller,
  ControllerRegistryIndex,
  DecompressInterceptor,
  Delete,
  EndpointUtil,
  ExcludeInterceptors,
  Get,
  HeaderParam,
  Patch,
  Post,
  Put,
  Query,
  QueryParam,
  RespondInterceptor,
  type WebAsyncContext,
  WebCommonUtil
} from '@travetto/web';

const QUERY_PARAM = 'TRV_RPC_INPUTS';
const HEADER_PARAM = `X-${QUERY_PARAM.replaceAll('_', '-')}`;

@Controller('/rpc')
@ExcludeInterceptors(
  value =>
    !(
      value instanceof DecompressInterceptor ||
      value instanceof BodyInterceptor ||
      value instanceof RespondInterceptor ||
      value.category === 'global'
    )
)
@IsPrivate()
export class WebRpcController {
  @Inject()
  ctx: WebAsyncContext;

  /**
   * Allow for extra method-based requests
   */
  @Get('/:target')
  onGetRequest(target: string, @QueryParam(QUERY_PARAM) paramInput?: string): Promise<unknown> {
    return this.onRequest(target, paramInput);
  }

  @Delete('/:target')
  onDeleteRequest(target: string, @QueryParam(QUERY_PARAM) paramInput?: string): Promise<unknown> {
    return this.onRequest(target, paramInput);
  }

  @Put('/:target')
  onPutRequest(target: string, @HeaderParam(HEADER_PARAM) paramInput?: string, @Body() body?: Any): Promise<unknown> {
    return this.onRequest(target, paramInput, body);
  }

  @Query('/:target')
  onQueryRequest(target: string, @HeaderParam(HEADER_PARAM) paramInput?: string, @Body() body?: Any): Promise<unknown> {
    return this.onRequest(target, paramInput, body);
  }

  @Patch('/:target')
  onPatchRequest(target: string, @HeaderParam(HEADER_PARAM) paramInput?: string, @Body() body?: Any): Promise<unknown> {
    return this.onRequest(target, paramInput, body);
  }

  /**
   * RPC main entrypoint
   */
  @Post('/:target')
  async onRequest(target: string, @HeaderParam(HEADER_PARAM) paramInput?: string, @Body() body?: Any): Promise<unknown> {
    const endpoint = ControllerRegistryIndex.getEndpointConfigById(target);

    if (!endpoint?.filter) {
      throw new RuntimeError('Unknown endpoint', { category: 'notfound' });
    }

    const { request } = this.ctx;

    let params: unknown[];

    // Allow request to read inputs from header
    if (paramInput) {
      params = JSONUtil.fromBase64(paramInput);
    } else if (Array.isArray(body)) {
      // Params passed via body
      params = body;

      const bodyParamIdx = endpoint.parameters.findIndex(config => config.location === 'body');
      if (bodyParamIdx >= 0) {
        // Re-assign body
        request.body = params[bodyParamIdx];
      }
    } else if (body) {
      throw new RuntimeError('Invalid parameters, must be an array', { category: 'data' });
    } else {
      params = [];
    }

    const final = endpoint.parameters.map((config, i) =>
      config.location === 'body' && paramInput ? EndpointUtil.MissingParamSymbol : params[i]
    );
    WebCommonUtil.setRequestParams(request, final);

    // Dispatch
    return endpoint.filter({ request });
  }
}
