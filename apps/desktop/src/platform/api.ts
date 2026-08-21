/**
 * Porta única para o host.
 *
 * Existe por um motivo só: o token de sessão. O host sorteia um segredo a cada abertura e
 * injeta no `index.html` servido; toda rota `/api/*` exige apresentá-lo. Espalhar esse
 * cabeçalho por doze chamadas de `fetch` garantiria que uma delas seria esquecida — e o
 * sintoma seria um 403 solitário em alguma ação rara, meses depois.
 *
 * Por que o token passou a existir: o host agora **executa comandos**, e ele mora numa porta
 * de loopback que qualquer processo local consegue varrer. Sem o segredo, "estar na máquina"
 * bastaria para rodar código. Ver `host/servidor.py`, seção "Portão da API".
 */

declare global {
  interface Window {
    __FILECITY_TOKEN__?: string;
  }
}

export function apiToken(): string {
  return (typeof window !== 'undefined' && window.__FILECITY_TOKEN__) || '';
}

/** `fetch` com o token no cabeçalho. Mesma assinatura do original. */
export function api(caminho: string, init: RequestInit = {}): Promise<Response> {
  const cabecalhos = new Headers(init.headers);
  const token = apiToken();
  if (token) cabecalhos.set('X-FileCity-Token', token);
  return fetch(caminho, { ...init, headers: cabecalhos });
}

/**
 * URL com o token na query.
 *
 * Só para `EventSource`, que **por especificação não aceita cabeçalho nenhum**. O segredo
 * não sai do loopback, então a query é aceitável aqui — e é a única saída.
 */
export function apiUrl(caminho: string): string {
  const token = apiToken();
  if (!token) return caminho;
  const separador = caminho.includes('?') ? '&' : '?';
  return `${caminho}${separador}token=${encodeURIComponent(token)}`;
}

/** Corpo JSON + token, o formato de quase toda rota de escrita. */
export function apiPost(caminho: string, corpo: unknown): Promise<Response> {
  return api(caminho, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(corpo),
  });
}
