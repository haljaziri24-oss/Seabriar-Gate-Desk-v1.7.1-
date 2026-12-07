/* Loads the text-recognition worker. The English model is published as base64 text
   (artifacts serve text, not .gz archives); this turns it back into bytes. */
(function () {
  var realFetch = self.fetch.bind(self);
  self.fetch = function (u, o) {
    var s = String(u && u.url ? u.url : u);
    if (/eng\.traineddata(\.gz)?$/.test(s)) {
      return realFetch(s.replace(/eng\.traineddata(\.gz)?$/, 'eng-traineddata-gz.b64.txt'), o).then(function (r) {
        if (!r.ok) return r;
        return r.text().then(function (t) {
          var bin = atob(t.trim()), n = bin.length, a = new Uint8Array(n);
          for (var i = 0; i < n; i++) a[i] = bin.charCodeAt(i);
          return new Response(a, { status: 200 });
        });
      });
    }
    return realFetch(u, o);
  };
  importScripts('worker.min.js');
})();
