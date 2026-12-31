import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parse } from '../src/xml.ts';
import { select, toText } from '../src/xpath.ts';

const root = parse(`<f xmlns:c="urn:c"><c:s no="1"><m>10</m><t>5.5</t></c:s><c:s no="2"><m>3</m><t>0.1</t></c:s><c:s no="3"><m/><t>0.2</t></c:s><!--son--></f>`);
const value = (source: string) => toText(select(source, root, { c: 'urn:c' }));

for (const [source, wanted] of [
  ['string-length(4 div 3)', '17'],
  ['concat("NaN", 0.2 - 10, "-")', 'NaN-9.800000000000001-'],
  ['string(31 div 3)', '10.3333333333333'],
  ['sum(//t[. < 1])', '0.3'],
  ['//c:s[2]/@no', '2'],
  ['//c:s[last()]/@no', '3'],
  ['(//m | //t)[4]', '0.1'],
  ['//t[. = ../preceding-sibling::*/t]', ''],
  ['count(//c:s[m > 2])', '2'],
  ['//c:s[not(m/text())]/@no', '3'],
  ['name(//*[@no="2"])', 'c:s'],
  ['string(//comment())', 'son'],
  ['substring("12345", 1.5, 2.6)', '234'],
  ['substring("12345", 0, 3)', '12'],
  ['substring("12345", -42, 1 div 0)', '12345'],
  ['round(-2.5)', '-2'],
  ['5 mod -2', '1'],
  ['- - 3', '3'],
  ['1 div 0', 'Infinity'],
  ['"a" = "b" or 2 >= 2 and not(false())', 'true'],
  ['translate("İSTANBUL", "İU", "iü")', 'iSTANBüL'],
  ['normalize-space("  a \n b ")', 'a b'],
  ['string-length("😀ğ")', '2'],
  ['//m != 3', 'true'],
  ['1000000 * 1000000', '1000000000000'],
  ['//div | //mod | //and', ''],
] as const) {
  test(source, () => assert.equal(value(source), wanted));
}

test('bozuk ifade yakalanır', () => {
  for (const source of ['', '1 +', '//', 'a[', 'f(', '"a', 'x:a', '$', 'a b', '@@a']) assert.throws(() => value(source), Error, source);
});
