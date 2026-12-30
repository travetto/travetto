<!-- json
{
  "sourceId": "core-aws-lambda-package-and-deploy",
  "repositoryId": "travetto",
  "filePath": "module/llm-support/resources/snippets/code/aws-lambda-package-and-deploy.yml.tpl",
  "capabilityTags": ["aws", "lambda", "packaging", "deploy"],
  "operationIds": ["aws-lambda-package-and-deploy"],
  "applicability": ["framework-native"],
  "notes": [
    "Package and deploy Lambda artifacts through CI with explicit environment controls.",
    "Use @travetto/web-http instead of @travetto/web-aws-lambda when deploying HTTP Lambdas (e.g., Lambda Web Adapter or Function URL streaming), and set WEB_HTTP_ENDPOINT=\"$AWS_LAMBDA_HTTP_ENDPOINT\"."
  ]
}
-->

# core-aws-lambda-package-and-deploy

- Source: `module/llm-support/resources/snippets/code/aws-lambda-package-and-deploy.yml.tpl`
- Capability tags: aws, lambda, packaging, deploy
- Applicability: framework-native
- Notes:
  - Package and deploy Lambda artifacts through CI with explicit environment controls.
  - Use @travetto/web-http instead of @travetto/web-aws-lambda when deploying HTTP Lambdas (e.g., Lambda Web Adapter or Function URL streaming), and set WEB_HTTP_ENDPOINT="$AWS_LAMBDA_HTTP_ENDPOINT".
