# HIGHLANDER: edición de fotos (tres niveles)

La ruta de edición existente usa la API de imágenes de OpenRouter, no chat completions, para admitir los nuevos modelos de imagen. Conserva la validación de propiedad de la foto y un único intento de herramienta por mensaje. El modelo conversacional que llama al editor también requiere una clave válida de OpenRouter.

Configuración privada en .env (no incluir claves en GitHub):
```
HIGHLANDER_IMAGE_EDITING=true
HIGHLANDER_IMAGE_TIER=economic
```

Valores del nivel: economic = Gemini 3.1 Flash Lite Image; standard = Gemini 3.1 Flash Image; premium = GPT-Image-2.6 Sunburst. Reiniciar el servidor después de cambiar el nivel. Para una demo privada elegir premium. No se selecciona por texto del usuario ni por parámetros de la petición.

Son modelos de pago, incluso economic. La API key de OpenRouter debe tener saldo y límite de gasto positivo. No equivale a una suscripción de usuario ni implementa cuotas gratuitas. No abrir esta función a usuarios públicos hasta implementar presupuestos y límites persistentes, reservas atómicas y autorización por plan. Mantener el editor desactivado fuera de una demo controlada mientras no haya esas protecciones. El código no amplía la edición a imágenes sin adjunto ni añade generación desde cero. No se cambian los demás modelos, PDF ni adjuntos.

Referencia: https://openrouter.ai/blog/tutorials/nano-banana/
