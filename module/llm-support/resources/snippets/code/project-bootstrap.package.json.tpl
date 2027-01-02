{
  "name": "{{projectName}}",
  "private": true,
  "type": "module",
  "scripts": {
    "test": "trv test",
    "start": "trv web:http"
  },
  "dependencies": {
    "@travetto/di": "^9.0.0",
    "@travetto/runtime": "^9.0.0",
    "@travetto/schema": "^9.0.0",
    "@travetto/web": "^9.0.0",
    "@travetto/web-http": "^9.0.0",
    "tslib": "^2.9.1"
  },
  "devDependencies": {
    "@travetto/cli": "^9.0.0",
    "@travetto/compiler": "^9.0.0",
    "@travetto/transformer": "^9.0.0",
    "@types/node": "^26.6.12",
    "typescript": "^7.1.2"
  }
}
