import demo from '../assets/encarte-exemplo.jpg';
import color from '../assets/bravox-colorida.png';
import white from '../assets/bravox-branca.png';
import shell from '../tv/dist/index.html';
import {handle} from './router.mjs';
const assets={demo:new Uint8Array(demo),color:new Uint8Array(color),white:new Uint8Array(white),shell};
export default {fetch(req,env){return handle(req,env,assets);}};
