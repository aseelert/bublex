import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import AiModelPill from './AiModelPill';
import { resetFeatureModelCache } from '../../hooks/useFeatureModel';

const api = vi.hoisted(() => ({ get: vi.fn(), save: vi.fn(), flag: vi.fn() }));
vi.mock('../../services/api/ai-settings.api', () => ({
  getFeatureModels: api.get, saveFeatureModels: api.save, getAISettings: vi.fn().mockResolvedValue({ chat_model: 'llama3' }),
}));
vi.mock('../../services/api/admin.api', () => ({ setFeatureFlag: api.flag }));

const data = (enabled: boolean, summaryProvider: string | null = null, model: string | null = null) => ({
  enabled,
  features: [
    { id: 'summary', label: 'Note summary', description: '', provider_id: summaryProvider, model },
    { id: 'chat', label: 'Notes chat', description: '', provider_id: null, model: null },
  ],
  providers: [
    { id: 'ollama', label: 'Ollama', kind: 'ollama', models: ['llama3'] },
    { id: 'p1', label: 'Claude', kind: 'anthropic', models: ['sonnet', 'haiku'] },
  ],
});

beforeEach(() => { resetFeatureModelCache(); vi.clearAllMocks(); });

describe('AiModelPill popover', () => {
  it('shows the external provider with a dot and lists providers with models', async () => {
    api.get.mockResolvedValue(data(true, 'p1', 'sonnet'));
    render(<AiModelPill feature="summary" />);
    const pill = await screen.findByRole('button', { name: /Claude · sonnet/ });
    expect(screen.getByTestId('ai-model-dot')).toBeTruthy();
    fireEvent.click(pill);
    expect(await screen.findByText('Model for Note summary')).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Ollama' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'sonnet' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('radio', { name: 'haiku' }).getAttribute('aria-checked')).toBe('false');
    expect(screen.getByRole('link', { name: 'All AI models' }).getAttribute('href')).toBe('/settings?section=ai&tab=features');
  });

  it('saves all routes with this one changed and fires the change event; Esc returns focus', async () => {
    api.get.mockResolvedValue(data(true));
    api.save.mockResolvedValue(data(true, 'p1', 'haiku'));
    const changed = vi.fn();
    window.addEventListener('feature-models-changed', changed);
    render(<AiModelPill feature="summary" />);
    const pill = await screen.findByRole('button', { name: /Ollama|llama3/ });
    fireEvent.click(pill);
    fireEvent.click(await screen.findByRole('radio', { name: 'haiku' }));
    await waitFor(() => expect(api.save).toHaveBeenCalled());
    expect(api.save).toHaveBeenCalledWith({ summary: { provider_id: 'p1', model: 'haiku' }, chat: { provider_id: null, model: null } });
    await waitFor(() => expect(changed).toHaveBeenCalled());
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(pill);
    window.removeEventListener('feature-models-changed', changed);
  });

  it('when disabled asks for confirmation before turning external models on', async () => {
    api.get.mockResolvedValue(data(false));
    api.flag.mockResolvedValue({ key: 'ai_external_features', enabled: true });
    render(<AiModelPill feature="summary" />);
    fireEvent.click(await screen.findByRole('button', { name: /Ollama|llama3/ }));
    expect(await screen.findByText('Only the local model is used right now.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Turn on external models' }));
    expect(screen.getByText('The note text will be sent to the chosen provider. Turn on?')).toBeTruthy();
    expect(api.flag).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText(/Turn on\?/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Turn on external models' }));
    fireEvent.click(screen.getByRole('button', { name: 'Yes' }));
    await waitFor(() => expect(api.flag).toHaveBeenCalledWith('ai_external_features', true));
  });
});
