import {keeperBootstrapStatus} from '../health.mjs';
export const GET=(request:Request)=>keeperBootstrapStatus(request);
