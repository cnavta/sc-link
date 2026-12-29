// Jest configuration (technical-architecture 7.1, 7.4).
// Two projects: unit tests (*.test.ts) and component tests (*.component.test.ts), so component tests can run alone.
const fs = require('node:fs');
const path = require('node:path');

const tsJest = ['ts-jest', { tsconfig: 'tsconfig.json' }];
const common = {
  testEnvironment: 'node',
  roots: ['<rootDir>/src'],
  transform: { '^.+\\.ts$': tsJest },
  moduleFileExtensions: ['ts', 'js', 'json'],
};

// 85% lines overall; 90% for src/filter/ (added once that folder exists, because Jest fails a path threshold
// that matches no files).
const coverageThreshold = { global: { lines: 85 } };
if (fs.existsSync(path.join(__dirname, 'src', 'filter'))) {
  coverageThreshold['./src/filter/'] = { lines: 90 };
}

/** @type {import('jest').Config} */
module.exports = {
  projects: [
    {
      ...common,
      displayName: 'unit',
      testMatch: ['<rootDir>/src/**/*.test.ts'],
      testPathIgnorePatterns: ['/node_modules/', '\\.component\\.test\\.ts$'],
    },
    {
      ...common,
      displayName: 'component',
      testMatch: ['<rootDir>/src/**/*.component.test.ts'],
    },
  ],
  collectCoverageFrom: ['src/**/*.ts', '!src/**/*.test.ts', '!src/**/__tests__/**', '!src/testing/**'],
  coverageThreshold,
  coverageReporters: ['text-summary', 'lcov'],
};
