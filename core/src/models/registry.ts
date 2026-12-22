/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import {logger} from '../utils/logger.js';

import {ApigeeLlm} from './apigee_llm.js';
import {BaseLlm} from './base_llm.js';
import {Gemini} from './google_llm.js';

/**
 * type[BaseLlm] equivalent in TypeScript, represents a class that can be new-ed
 * to create a BaseLlm instance.
 */
export type BaseLlmType = (new (params: {model: string}) => BaseLlm) & {
  readonly supportedModels: Array<string | RegExp>;
};

/**
 * A simple LRU cache.
 */
// TODO - b/425992518: consider remove this. model resolution is not frequent.
class LRUCache<K, V> {
  private readonly maxSize: number;
  private cache: Map<K, V>;

  constructor(maxSize: number) {
    this.maxSize = maxSize;
    this.cache = new Map<K, V>();
  }

  get(key: K): V | undefined {
    const item = this.cache.get(key);
    if (item) {
      // Map maintians insertion order.
      this.cache.delete(key);
      this.cache.set(key, item);
    }
    return item;
  }

  set(key: K, value: V): void {
    if (this.cache.size >= this.maxSize && !this.cache.has(key)) {
      const lruKey = this.cache.keys().next().value;
      if (lruKey !== undefined) {
        this.cache.delete(lruKey);
      }
    }
    this.cache.set(key, value);
  }
}

/**
 * Registry for LLMs.
 */
export class LLMRegistry {
  /**
   * Key is the regex or string pattern that matches the model name.
   * Value is the tuple of compiled RegExp pattern and class that implements the model.
   * Optimization: Pre-compiling RegExp patterns avoids repeated `new RegExp(...)` creation
   * during model resolution iterations.
   */
  private static llmRegistryDict: Map<
    string | RegExp,
    {pattern: RegExp; llmCls: BaseLlmType}
  > = new Map();
  private static resolveCache = new LRUCache<string, BaseLlmType>(32);

  /**
   * Creates a new LLM instance.
   * @param model The model name.
   * @returns The LLM instance.
   */
  static newLlm(model: string): BaseLlm {
    return new (LLMRegistry.resolve(model))({model});
  }

  private static _register(
    modelNameRegex: string | RegExp,
    llmCls: BaseLlmType,
  ) {
    if (LLMRegistry.llmRegistryDict.has(modelNameRegex)) {
      logger.info(
        `Updating LLM class for ${modelNameRegex} from ${LLMRegistry.llmRegistryDict.get(modelNameRegex)?.llmCls} to ${llmCls}`,
      );
    }

    // Pre-compile the RegExp pattern once at registration time.
    // Replicates Python's `re.fullmatch` by anchoring to start (^) and end ($).
    const pattern = new RegExp(
      `^${modelNameRegex instanceof RegExp ? modelNameRegex.source : modelNameRegex}$`,
      modelNameRegex instanceof RegExp ? modelNameRegex.flags : undefined,
    );

    LLMRegistry.llmRegistryDict.set(modelNameRegex, {pattern, llmCls});
  }

  /**
   * Registers a new LLM class.
   * @param llmCls The class that implements the model.
   */
  static register<T extends BaseLlm>(
    llmCls: (new (params: {model: string}) => T) & {
      readonly supportedModels: Array<string | RegExp>;
    },
  ) {
    for (const regex of llmCls.supportedModels) {
      LLMRegistry._register(regex, llmCls);
    }
  }

  /**
   * Resolves the model to a BaseLlm subclass.
   * @param model The model name.
   * @returns The BaseLlm subclass.
   * @throws If the model is not found.
   */
  static resolve(model: string): BaseLlmType {
    const cachedLlm = LLMRegistry.resolveCache.get(model);
    if (cachedLlm) {
      return cachedLlm;
    }

    for (const {pattern, llmCls} of LLMRegistry.llmRegistryDict.values()) {
      // Safeguard against stateful RegExp matching if global/sticky flags are present
      pattern.lastIndex = 0;
      if (pattern.test(model)) {
        LLMRegistry.resolveCache.set(model, llmCls);
        return llmCls;
      }
    }

    throw new Error(`Model ${model} not found.`);
  }
}

/** Registers default LLM factories, e.g. for Gemini models. */
LLMRegistry.register(Gemini);
LLMRegistry.register(ApigeeLlm);
