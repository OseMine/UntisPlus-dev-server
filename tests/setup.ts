// Ensure fetch is available globally (Node 18+ has it natively)
// This file runs before tests to set up the environment
globalThis.fetch = globalThis.fetch;
globalThis.Headers = globalThis.Headers;
globalThis.Request = globalThis.Request;
globalThis.Response = globalThis.Response;