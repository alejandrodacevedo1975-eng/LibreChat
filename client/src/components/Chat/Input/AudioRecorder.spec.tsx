import { render, screen, fireEvent } from '@testing-library/react';
import AudioRecorder, { EnableMicrophoneButton } from './AudioRecorder';

const mockStart = jest.fn();
const mockStop = jest.fn();
const mockSetValue = jest.fn();
const mockAsk = jest.fn();

jest.mock('~/hooks', () => ({
  useLocalize: () => (key: string) => key,
  useGetAudioSettings: () => ({ speechToTextEndpoint: 'browser' }),
  useSpeechToText: () => ({
    isListening: false,
    isLoading: false,
    startRecording: mockStart,
    stopRecording: mockStop,
  }),
}));
jest.mock('@librechat/client', () => ({
  useToastContext: () => ({ showToast: jest.fn() }),
  TooltipAnchor: ({ render }: { render: React.ReactNode }) => render,
  ListeningIcon: () => null,
  Spinner: () => null,
}));
jest.mock('~/common', () => ({ globalAudioId: 'global-audio' }));
jest.mock('~/utils', () => ({ cn: (...args: string[]) => args.join(' ') }));

const methods = {
  setValue: mockSetValue,
  reset: jest.fn(),
  getValues: () => '',
} as unknown as React.ComponentProps<typeof AudioRecorder>['methods'];

describe('HIGHLANDER microphone', () => {
  beforeEach(() => jest.clearAllMocks());
  it('is visible on first render without a mounted textarea ref', () => {
    render(<AudioRecorder methods={methods} ask={mockAsk} disabled={false} isSubmitting={false} />);
    const button = screen.getByRole('button', { name: 'com_ui_use_micrphone' });
    expect(button).toBeInTheDocument();
    fireEvent.click(button);
    expect(mockStart).toHaveBeenCalledTimes(1);
    expect(mockAsk).not.toHaveBeenCalled();
  });
  it('shows a microphone control for existing users with dictation disabled, without recording', () => {
    const enable = jest.fn();
    render(<EnableMicrophoneButton disabled={false} onEnable={enable} />);
    fireEvent.click(screen.getByRole('button', { name: 'com_nav_speech_to_text' }));
    expect(enable).toHaveBeenCalledTimes(1);
    expect(mockStart).not.toHaveBeenCalled();
    expect(mockAsk).not.toHaveBeenCalled();
  });
  it('cannot start when the chat is disabled', () => {
    render(<AudioRecorder methods={methods} ask={mockAsk} disabled={true} isSubmitting={false} />);
    const button = screen.getByRole('button', { name: 'com_ui_use_micrphone' });
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(mockStart).not.toHaveBeenCalled();
  });
});
