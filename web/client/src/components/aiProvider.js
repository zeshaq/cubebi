// Earlier platform versions always used Anthropic and omitted the field.
export function aiProviderName(provider = 'anthropic') {
  if (provider === 'openai') return 'OpenAI';
  if (provider === 'deepseek') return 'DeepSeek';
  if (provider === 'anthropic') return 'Anthropic';
  return 'the configured AI provider';
}
