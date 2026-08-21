import { useEffect, useMemo } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Vector3 } from 'three';

declare global {
  interface Window {
    __filecity?: {
      calls: number;
      triangles: number;
      lines: number;
      geometries: number;
      textures: number;
      programs: number;
      /** para onde a câmera olha, em coordenadas de mundo */
      target: [number, number, number];
      zoom: number;
    };
  }
}

/** Mesma direção e distância do IsoRig. A câmera é sempre alvo + direção fixa, então o alvo
 *  se recupera exatamente da posição — sem precisar acessar os controles daqui. */
const ISO_DIR = new Vector3(1, 1, 1).normalize();
const CAMERA_DISTANCE = 90;

/**
 * Publica as contagens do renderer em `window.__filecity` para a bancada ler.
 *
 * Fica atrás de `?diag` porque é instrumentação, não recurso: sem a flag, não monta e não custa
 * nada. Draw calls e triângulos são a métrica certa para julgar a fusão de geometria — FPS
 * depende de GPU, driver e resolução, e num renderizador por software mede o custo do bloom,
 * não o da cena.
 */
export function Diagnostics() {
  const { gl, camera } = useThree();
  const alvo = useMemo(() => new Vector3(), []);

  useEffect(() => {
    // `info` zera a cada chamada de render, e o bloom faz vários passes por frame. Lendo no
    // meio do frame só se enxerga o último passe (1 draw call, o quad de tela cheia). Com
    // autoReset desligado, os passes somam e o total é lido/zerado uma vez por frame.
    gl.info.autoReset = false;
    return () => {
      gl.info.autoReset = true;
      delete window.__filecity;
    };
  }, [gl]);

  useFrame(() => {
    const info = gl.info;
    alvo.copy(camera.position).addScaledVector(ISO_DIR, -CAMERA_DISTANCE);

    // Valores do frame ANTERIOR, já completo — inclusive os passes de pós-processamento.
    window.__filecity = {
      calls: info.render.calls,
      triangles: info.render.triangles,
      lines: info.render.lines,
      geometries: info.memory.geometries,
      textures: info.memory.textures,
      programs: info.programs?.length ?? 0,
      // Alvo e zoom entram porque a cena nunca fica parada (partículas, naves, pulsos), então
      // comparar capturas de tela não consegue medir para onde a câmera está olhando — o
      // medidor mediria a animação. Com o número, o teste de navegação vira exato.
      target: [alvo.x, alvo.y, alvo.z],
      zoom: 'zoom' in camera ? camera.zoom : 0,
    };
    info.reset();
  });

  return null;
}
