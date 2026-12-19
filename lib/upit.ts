/**
 * Upit za pretragu. Nadovezana pitanja ("Imaš li program tog događaja?", "A nedjeljom?") sama za
 * sebe ne nose temu, pa pretraga za njih vraća nasumične izvore. Tada ispred pitanja dodajemo
 * prethodno korisnikovo pitanje; model cijelu povijest ionako već dobiva.
 */
const ZAMJENICA =
  /(^|\s)(tog|toga|tom|tome|tomu|taj|ta|tu|to|te|ti|tim|tih|ovog|ovoga|ovaj|onaj|onog|njega|njemu|njih|njima|njoj|nju|njezin\w*|njegov\w*|tamo|ondje|isti|ista|isto|istog|iste)(?=\s|$)/;
const NASTAVAK = /^(a|i|ili|pa|što s|sto s|koliko to|zašto|zasto|gdje to|kada to|kad to)\s/;

/** Prethodno pitanje na koje se zadnje nadovezuje; null = pitanje je samostalno. */
export function prethodnoPitanje(korisnicka: string[]): string | null {
  const zadnje = korisnicka[korisnicka.length - 1] ?? '';
  const prethodno = korisnicka[korisnicka.length - 2];
  if (!prethodno) return null;
  const q = zadnje.toLowerCase().replace(/[.,!?;:()"„”]/g, ' ').replace(/\s+/g, ' ').trim();
  const rijeci = q.split(' ').length;
  const nadovezano = rijeci <= 2 || (rijeci <= 9 && (ZAMJENICA.test(q) || NASTAVAK.test(`${q} `)));
  return nadovezano ? prethodno.slice(0, 300) : null;
}

export function upitZaPretragu(korisnicka: string[]): string {
  const zadnje = korisnicka[korisnicka.length - 1] ?? '';
  const p = prethodnoPitanje(korisnicka);
  return p ? `${p} ${zadnje}` : zadnje;
}
