// Deliberately conservative: do not book if the spoken confirmation is ambiguous.
// Explicit ordinal choices and yes/no in the four supported languages. No substring
// matching ("not yes", "yes, but..." and medication queries must not confirm).
const clean = text => String(text ?? '').normalize('NFKC').toLowerCase().trim().replace(/[.!?।,]+$/u, '').trim();
const yes = new Set(['yes','yes please','confirm','confirm booking','book it','yes confirm','అవును','సరే','అవును సరే','నిర్ధారించండి','हाँ','हां','जी हाँ','ठीक है','पक्का करें','ಹೌದು','ಸರಿ','ಖಚಿತಪಡಿಸಿ']);
const no = new Set(['no','cancel','no thanks','do not book','not now','కాదు','వద్దు','రద్దు','నहीं','नही','रद्द करें','ಬೇಡ','ಇಲ್ಲ','ರದ್ದು']);
const choices = [
  ['1','one','first','first one','option one','option 1','number one','number 1','the first one','మొదటి','మొదటిది','ఒకటి','౧','पहला','पहली','एक','१','ಮೊದಲ','ಮೊದಲನೆಯದು','ಒಂದು','೧'],
  ['2','two','second','second one','option two','option 2','number two','number 2','the second one','రెండవ','రెండవది','రెండు','౨','दूसरा','दूसरी','दो','२','ಎರಡನೇ','ಎರಡು','೨'],
  ['3','three','third','third one','option three','option 3','number three','number 3','the third one','మూడవ','మూడవది','మూడు','౩','तीसरा','तीसरी','तीन','३','ಮೂರನೇ','ಮೂರು','೩'],
].map(x => new Set(x));
export function spokenBookingChoice(text, { count, selected }) {
  const s = clean(text).replace(/[,।.!]+/g,' ').replace(/\s+/g,' ');
  if (no.has(s)) return { kind: 'cancel' };
  if (selected != null) return (yes.has(s) || /^(?:(?:yes|yeah|yep|ok|okay|sure|please) )*(?:yes|confirm(?: booking)?|book it|go ahead|do it)(?: please)?$/i.test(s) || /^(?:అవును|సరే|हाँ|हां|ಹೌದು|ಸರಿ)(?: (?:అవును|సరే|हाँ|हां|ಹೌದು|ಸರಿ))*$/.test(s)) ? { kind: 'confirm' } : { kind: 'unclear' };
  const i = choices.findIndex(set => set.has(s));
  return i >= 0 && i < count ? { kind: 'select', index: i } : { kind: 'unclear' };
}
