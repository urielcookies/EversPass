import { cutOutObject, type ObjectSearch } from './objectCut';

// Off the main thread, so the photo can still be moved while it looks.
self.onmessage = ({ data }: MessageEvent<ObjectSearch>) => {
  self.postMessage(cutOutObject(data));
};
