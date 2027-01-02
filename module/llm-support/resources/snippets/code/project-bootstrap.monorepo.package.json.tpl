{
  "name": "{{projectName}}",
  "private": true,
  "type": "module",
  "engines": {
    "node": ">=26.12.1"
  },
  "workspaces": [
    "packages/*"
  ],
  "scripts": {
    "build": "trvc -b",
    "start": "npm run -w {{workspaceName}} start",
    "test": "npm run -w {{workspaceName}} test"
  }
}
