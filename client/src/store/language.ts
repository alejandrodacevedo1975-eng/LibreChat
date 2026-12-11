import Cookies from 'js-cookie';
import { atomWithLocalStorage } from './utils';

const HIGHLANDER_DEFAULT_LANG = 'es-ES';

const defaultLang = () =>
  Cookies.get('lang') || localStorage.getItem('lang') || HIGHLANDER_DEFAULT_LANG;

const lang = atomWithLocalStorage('lang', defaultLang());

export default { lang };
