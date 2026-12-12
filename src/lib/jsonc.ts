// Both local plugin entry points load settings. Bundle these helpers together
// so loading either one doesn't require OpenCode to find jsonc-parser.
export {
  applyEdits,
  createScanner,
  findNodeAtLocation,
  getNodeValue,
  modify,
  type Node,
  parse,
  type ParseError,
  parseTree,
  printParseErrorCode,
} from "jsonc-parser";
