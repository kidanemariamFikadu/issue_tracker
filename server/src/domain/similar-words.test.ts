import { describe, expect, it } from 'vitest';
import { similarityWords } from './similar-words.js';

describe('similarityWords', () => {
  it('keeps Latin words of 4 or more letters and digits', () => {
    expect(similarityWords('App crashes on login 2024')).toEqual(['crashes', 'login', '2024']);
  });
  it('drops short Latin words', () => {
    expect(similarityWords('is it on')).toEqual([]);
  });
  it('matches Ethiopic words, which are short in characters', () => {
    expect(similarityWords('መተግበሪያው አይከፈትም')).toEqual(['መተግበሪያው', 'አይከፈትም']);
    expect(similarityWords('ክፍያ አልተሳካም')).toEqual(['ክፍያ', 'አልተሳካም']);
  });
  it('splits on punctuation and the Ethiopic word separator', () => {
    expect(similarityWords('ክፍያ፡ አልተሳካም')).toEqual(['ክፍያ', 'አልተሳካም']);
  });
  it('works for other scripts and accented letters', () => {
    expect(similarityWords('Ошибка входа, café')).toEqual(['ошибка', 'входа', 'café']);
  });
  it('is bounded and de-duplicated', () => {
    const many = Array.from({ length: 30 }, (_, i) => `word${i}`).join(' ');
    expect(similarityWords(many)).toHaveLength(10);
    expect(similarityWords('login login login')).toEqual(['login']);
  });
});
