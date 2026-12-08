import { useEffect, useRef, useState } from 'react';
import { useRecoilValue } from 'recoil';
import { useToastContext } from '@librechat/client';
import useGetAudioSettings from './useGetAudioSettings';
import store from '~/store';

// A fresh native recognition session on each explicit tap permits recovery after
// a denied permission, without reloading or keeping a microphone open.
type RecognitionResult = { isFinal: boolean; 0: { transcript: string } };
type NativeRecognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: { results: ArrayLike<RecognitionResult> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};
type RecognitionWindow = Window & {
  SpeechRecognition?: new () => NativeRecognition;
  webkitSpeechRecognition?: new () => NativeRecognition;
};

function errorMessage(code: string): string {
  switch (code) {
    case 'not-allowed':
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Permita el acceso al micrófono en el navegador y vuelva a pulsar el botón.';
    case 'audio-capture':
      return 'No se pudo acceder al micrófono. Compruebe que otra aplicación no lo esté usando.';
    case 'network':
    case 'service-not-allowed':
      return 'El servicio de reconocimiento de voz del navegador no está disponible. Compruebe su conexión o use el dictado del teclado.';
    case 'language-not-supported':
      return 'El navegador no admite el idioma de dictado seleccionado.';
    case 'no-speech':
      return 'No se detectó voz. Pulse el micrófono y hable de nuevo.';
    default:
      return 'No se pudo iniciar o completar el dictado. Vuelva a pulsar el micrófono.';
  }
}

export default function useSpeechToTextBrowser(
  setText: (text: string) => void,
  onTranscriptionComplete: (text: string) => void,
) {
  const { showToast } = useToastContext();
  const { speechToTextEndpoint } = useGetAudioSettings();
  const language = useRecoilValue(store.languageSTT);
  const continuous = useRecoilValue(store.autoTranscribeAudio);
  const autoSend = useRecoilValue(store.autoSendText);
  const [isListening, setIsListening] = useState(false);
  const active = useRef<NativeRecognition | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const callbacks = useRef({ setText, onTranscriptionComplete, showToast });
  callbacks.current = { setText, onTranscriptionComplete, showToast };

  function clearTimer() {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }
  function release(session: NativeRecognition, abort: boolean) {
    if (active.current === session) active.current = null;
    session.onresult = session.onerror = session.onend = null;
    if (abort) {
      try { session.abort(); } catch { /* session already closed */ }
    }
  }
  function fail(session: NativeRecognition, code: string) {
    if (active.current !== session) return;
    clearTimer();
    release(session, true);
    setIsListening(false);
    callbacks.current.showToast({ message: errorMessage(code), status: 'error' });
  }
  useEffect(() => {
    setIsListening(false);
    return () => {
      clearTimer();
      if (active.current) release(active.current, true);
    };
  }, [speechToTextEndpoint]);

  function startRecording() {
    if (speechToTextEndpoint !== 'browser' || active.current) return;
    clearTimer();
    const w = window as RecognitionWindow;
    const Constructor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Constructor) {
      callbacks.current.showToast({
        message: 'Este navegador no admite el dictado de voz. Use el micrófono del teclado.',
        status: 'error',
      });
      return;
    }
    let session: NativeRecognition;
    try { session = new Constructor(); }
    catch {
      callbacks.current.showToast({ message: errorMessage('unknown'), status: 'error' });
      return;
    }
    active.current = session;
    session.lang = language || 'es-CO';
    session.continuous = continuous;
    session.interimResults = true;
    let finalText = '';
    let latestText = '';
    session.onresult = ({ results }) => {
      if (active.current !== session) return;
      const all: string[] = [];
      const finals: string[] = [];
      for (let i = 0; i < results.length; i++) {
        const result = results[i];
        const text = result[0]?.transcript?.trim();
        if (!text) continue;
        all.push(text);
        if (result.isFinal) finals.push(text);
      }
      finalText = finals.join(' ');
      latestText = all.join(' ');
      if (latestText) callbacks.current.setText(latestText);
    };
    session.onerror = ({ error }) => fail(session, error);
    session.onend = () => {
      if (active.current !== session) return;
      release(session, false);
      setIsListening(false);
      // Some mobile recognizers emit useful interim text but no final result.
      const text = latestText || finalText;
      if (!text) {
        callbacks.current.showToast({ message: errorMessage('no-speech'), status: 'warning' });
      } else if (autoSend >= 0 && finalText && finalText === latestText) {
        timer.current = setTimeout(() => {
          timer.current = null;
          callbacks.current.onTranscriptionComplete(finalText);
        }, autoSend * 1000);
      }
    };
    setIsListening(true);
    try { session.start(); }
    catch (error) { fail(session, error instanceof Error ? error.name : 'unknown'); }
  }
  function stopRecording() {
    if (!active.current) return;
    const session = active.current;
    try { session.stop(); }
    catch (error) { fail(session, error instanceof Error ? error.name : 'unknown'); }
  }
  return { isListening, isLoading: false, startRecording, stopRecording };
}
