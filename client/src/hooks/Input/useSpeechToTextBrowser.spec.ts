import { renderHook, act } from '@testing-library/react';
import useSpeechToTextBrowser from './useSpeechToTextBrowser';

const mockToast = jest.fn();
const mockSettings: Record<string, unknown> = { languageSTT: '', autoTranscribeAudio: false, autoSendText: -1 };
jest.mock('recoil', () => ({ useRecoilValue: (key: string) => mockSettings[key] }));
jest.mock('@librechat/client', () => ({ useToastContext: () => ({ showToast: mockToast }) }));
jest.mock('./useGetAudioSettings', () => ({ __esModule: true, default: () => ({ speechToTextEndpoint: 'browser' }) }));
jest.mock('~/store', () => ({ __esModule: true, default: { languageSTT: 'languageSTT', autoTranscribeAudio: 'autoTranscribeAudio', autoSendText: 'autoSendText' } }));

class MockRecognition {
  static sessions: MockRecognition[] = [];
  lang = '';
  continuous = false;
  interimResults = false;
  onresult: ((event: { results: unknown[] }) => void) | null = null;
  onerror: ((event: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  start = jest.fn();
  stop = jest.fn();
  abort = jest.fn();
  constructor() { MockRecognition.sessions.push(this); }
}
const original = Object.getOwnPropertyDescriptor(window, 'SpeechRecognition');
beforeEach(() => {
  MockRecognition.sessions = [];
  Object.defineProperty(window, 'SpeechRecognition', { configurable: true, value: MockRecognition });
});
afterEach(() => {
  if (original) Object.defineProperty(window, 'SpeechRecognition', original);
  else Reflect.deleteProperty(window, 'SpeechRecognition');
});
it('retries explicitly after denial using a new session and transcribes Spanish without auto-send', () => {
  const setText = jest.fn(), send = jest.fn();
  const { result, unmount } = renderHook(() => useSpeechToTextBrowser(setText, send));
  expect(MockRecognition.sessions).toHaveLength(0);
  act(() => result.current.startRecording());
  const first = MockRecognition.sessions[0];
  expect(first.lang).toBe('es-CO');
  act(() => first.onerror?.({ error: 'not-allowed' }));
  expect(result.current.isListening).toBe(false);
  expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('Permita') }));
  expect(first.abort).toHaveBeenCalled();
  act(() => result.current.startRecording());
  const second = MockRecognition.sessions[1];
  act(() => second.onresult?.({ results: [{ isFinal: true, 0: { transcript: 'Hola HIGHLANDER' } }] }));
  act(() => second.onend?.());
  expect(setText).toHaveBeenCalledWith('Hola HIGHLANDER');
  expect(send).not.toHaveBeenCalled();
  expect(result.current.isListening).toBe(false);
  unmount();
});
it('does not discard interim speech and aborts active recognition on unmount', () => {
  const setText = jest.fn(), send = jest.fn();
  const { result, unmount } = renderHook(() => useSpeechToTextBrowser(setText, send));
  act(() => result.current.startRecording());
  const session = MockRecognition.sessions[0];
  act(() => session.onresult?.({ results: [{ isFinal: false, 0: { transcript: 'Prueba de voz' } }] }));
  act(() => result.current.stopRecording());
  expect(session.stop).toHaveBeenCalledTimes(1);
  act(() => session.onend?.());
  expect(setText).toHaveBeenCalledWith('Prueba de voz');
  expect(send).not.toHaveBeenCalled();
  act(() => result.current.startRecording());
  const active = MockRecognition.sessions[1];
  unmount();
  expect(active.abort).toHaveBeenCalledTimes(1);
  expect(active.onresult).toBeNull();
});
it('reports service network errors without starting another recording automatically', () => {
  const { result } = renderHook(() => useSpeechToTextBrowser(jest.fn(), jest.fn()));
  act(() => result.current.startRecording());
  act(() => MockRecognition.sessions[0].onerror?.({ error: 'network' }));
  expect(result.current.isListening).toBe(false);
  expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('conexión') }));
  expect(MockRecognition.sessions).toHaveLength(1);
});
