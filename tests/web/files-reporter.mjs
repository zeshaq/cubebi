// A test reporter for Node's built-in runner that writes one line per test file that reported at least one test, as
// "ran <file>", and nothing else (plan 2.0 package 1). CI's static job runs it beside the normal reporter and compares
// the number of these lines with the number of test files in tests/web/, so a test file the glob does not reach fails
// the step instead of passing unseen.
export default async function* filesReporter(source) {
  const files = new Set();
  for await (const event of source) {
    if ((event.type === 'test:pass' || event.type === 'test:fail') && event.data?.nesting === 0 && event.data?.file) {
      files.add(event.data.file);
    }
  }
  for (const file of [...files].sort()) yield `ran ${file}\n`;
}
