{
  "name": "sample-app",
  "private": true,
  "type": "module",
  "scripts": {
    "lint:register": "trv lint:register",
    "prelint": "trv lint:register",
    "lint": "trv lint:check",
    "prelint:fix": "trv lint:register",
    "lint:fix": "trv lint:check --fix && trv lint:format"
  },
  "devDependencies": {
    "@travetto/lint": "^9.0.0"
  }
}
