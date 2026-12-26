import { relative } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import {
  classifyTestFile,
  classifyTestFiles,
  discoverTestFiles,
  requiresIsolatedProject,
} from "./test-project-classifier.js";

describe("test project classifier", () => {
  it("routes isolation hazards to isolated and pure tests to fast", () => {
    expect(requiresIsolatedProject('vi.mock("./module")')).toBe(true);
    expect(requiresIsolatedProject("expect(1 + 1).toBe(2)")).toBe(false);

    const projects = classifyTestFiles();
    expect(projects.isolated).toContain("tests/test-isolation.test.ts");
    expect(projects.fast).toContain("tests/core.pace.test.ts");
  });

  it("assigns every test file to exactly one project", () => {
    const files = discoverTestFiles();
    const projects = classifyTestFiles();
    const assignments = [...projects.fast, ...projects.isolated];

    expect(new Set(assignments).size).toBe(assignments.length);
    expect(new Set(assignments)).toEqual(
      new Set(files.map((file) => relative(process.cwd(), file))),
    );
    for (const file of files) {
      expect(classifyTestFile(file)).toBe(
        projects.isolated.includes(relative(process.cwd(), file)) ? "isolated" : "fast",
      );
    }
  });
});
