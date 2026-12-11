/**
 * The KI toolbox, shared by streit.bar and the Gesetzes-TÜV: calling the models (Claude through the Agent SDK,
 * Jev for typed judgments, web search), reading files in a process of their own, locating quotes word for word
 * in their source, and Stephan's argument model. Nothing in here knows a product, a database or a procedure.
 */
export * from "./provider.ts";
export * from "./agent-sdk.ts";
export * from "./fake.ts";
export * from "./jev.ts";
export * from "./web-search.ts";
export * from "./lesen.ts";
export * from "./ocr.ts";
export * from "./zitat.ts";
export * from "./modell.ts";
