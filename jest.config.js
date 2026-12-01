const tsNode = (extra = {}) => ({
  "^.+\\.tsx?$": [
    "ts-jest",
    {
      tsconfig: {
        module: "commonjs",
        moduleResolution: "node",
        jsx: "react-jsx",
        strict: true,
        noUncheckedIndexedAccess: true,
        esModuleInterop: true,
        skipLibCheck: true,
        types: ["node", "jest"],
        ...extra
      },
      diagnostics: true
    }
  ]
});

/** @type {import('jest').Config} */
module.exports = {
  projects: [
    {
      displayName: "node",
      testEnvironment: "node",
      testMatch: ["<rootDir>/tests/**/*.test.ts"],
      transform: tsNode()
    },
    {
      displayName: "web",
      testEnvironment: "jsdom",
      testMatch: ["<rootDir>/tests/web/**/*.test.tsx"],
      setupFilesAfterEnv: ["<rootDir>/tests/web/setup.ts"],
      transform: tsNode({ types: ["node", "jest", "@testing-library/jest-dom"] })
    }
  ]
};
