import { useMemo } from 'react';
import { CanvasTexture, LinearFilter, type Texture } from 'three';

interface Props {
  text: string;
  color: string;
  opacity: number;
  position: [number, number, number];
  /** altura do texto em unidades de mundo */
  size?: number;
}

const PAD = 24;
const FONT_PX = 64;

/**
 * Texto desenhado em canvas 2D em vez de `<Text>` do drei.
 *
 * Motivo: o troika (usado pelo drei/Text) baixa a fonte Roboto de um CDN em runtime. Sem rede,
 * ele suspende para sempre e leva a cena inteira junto — tela preta, sem erro visível. Num app
 * local-first empacotado com Tauri isso é inaceitável mesmo com internet: o mundo tem que
 * desenhar offline. Canvas 2D usa a fonte do sistema e não busca nada.
 */
function labelTexture(text: string): { texture: Texture; aspect: number } {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');

  if (!ctx) return { texture: new CanvasTexture(canvas), aspect: 4 };

  const font = `500 ${FONT_PX}px ui-monospace, Menlo, Consolas, monospace`;
  ctx.font = font;
  const spaced = text.split('').join('\u2009\u2009');
  const width = Math.ceil(ctx.measureText(spaced).width) + PAD * 2;
  const height = FONT_PX + PAD * 2;

  canvas.width = width;
  canvas.height = height;

  // Redefinir tamanho do canvas zera o contexto — a fonte precisa ser reaplicada aqui.
  ctx.font = font;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  ctx.fillText(spaced, width / 2, height / 2);

  const texture = new CanvasTexture(canvas);
  texture.minFilter = LinearFilter;
  texture.magFilter = LinearFilter;
  return { texture, aspect: width / height };
}

// Deitado no chão, alinhado ao grid: texto em billboard brigaria com a projeção isométrica e
// destruiria a leitura de maquete física.
export function GroundLabel({ text, color, opacity, position, size = 1.05 }: Props) {
  const { texture, aspect } = useMemo(() => labelTexture(text), [text]);
  const height = size * 1.6;

  return (
    // Rotação local Z de 45°: no isométrico com azimute de 45°, a direção de mundo (1,0,-1) é
    // a que projeta na horizontal da tela. Sem isso o texto sai na diagonal e fica ilegível.
    <mesh position={position} rotation={[-Math.PI / 2, 0, Math.PI / 4]}>
      <planeGeometry args={[height * aspect, height]} />
      {/* A textura é branca e a cor entra por `color`: uma textura por texto, não por cor. */}
      <meshBasicMaterial
        map={texture}
        color={color}
        transparent
        opacity={opacity}
        depthWrite={false}
        toneMapped={false}
      />
    </mesh>
  );
}
