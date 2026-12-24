/**
 * Browser half of the passkey ceremony. A form with data-passkey="create" or
 * "get" carries the WebAuthn options in data-options. Submitting it asks the
 * device first, then posts the result in the form's "credential" field.
 */
export const PASSKEY_SCRIPT = `
  <script>
    (function () {
      var forms = document.querySelectorAll('form[data-passkey]');
      var decode = function (value) {
        var text = atob(value.replace(/-/g, '+').replace(/_/g, '/'));
        return Uint8Array.from(text, function (c) { return c.charCodeAt(0); });
      };
      var encode = function (buffer) {
        var text = '';
        new Uint8Array(buffer).forEach(function (b) { text += String.fromCharCode(b); });
        return btoa(text).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');
      };
      var decodeIds = function (list) {
        return (list || []).map(function (item) { return Object.assign({}, item, { id: decode(item.id) }); });
      };
      var ask = function (kind, options) {
        options.challenge = decode(options.challenge);
        if (kind === 'create') {
          options.user.id = decode(options.user.id);
          options.excludeCredentials = decodeIds(options.excludeCredentials);
          return navigator.credentials.create({ publicKey: options });
        }
        options.allowCredentials = decodeIds(options.allowCredentials);
        return navigator.credentials.get({ publicKey: options });
      };
      var serialize = function (credential) {
        var source = credential.response;
        var result = { id: credential.id, clientDataJSON: encode(source.clientDataJSON) };
        if (source.attestationObject) {
          result.authenticatorData = encode(source.getAuthenticatorData());
          result.publicKey = encode(source.getPublicKey());
          result.publicKeyAlgorithm = source.getPublicKeyAlgorithm();
          result.transports = source.getTransports();
        } else {
          result.authenticatorData = encode(source.authenticatorData);
          result.signature = encode(source.signature);
        }
        return JSON.stringify(result);
      };
      forms.forEach(function (form) {
        var button = form.querySelector('button');
        var status = form.querySelector('[role="status"]');
        if (!window.PublicKeyCredential || !AuthenticatorAttestationResponse.prototype.getPublicKey) {
          button.disabled = true;
          status.textContent = 'This browser does not support passkeys.';
          return;
        }
        form.addEventListener('submit', function (event) {
          event.preventDefault();
          if (button.disabled) return;
          button.disabled = true;
          status.textContent = 'Waiting for your device...';
          ask(form.dataset.passkey, JSON.parse(form.dataset.options)).then(function (credential) {
            form.elements.credential.value = serialize(credential);
            status.textContent = 'Verifying...';
            form.submit();
          }).catch(function (error) {
            button.disabled = false;
            status.textContent = error && error.name === 'InvalidStateError'
              ? 'This device already has a passkey for you.'
              : 'Your device did not confirm. Try again' + (form.dataset.passkey === 'get' ? ', or use your PIN.' : '.');
          });
        });
      });
    })();
  </script>`;
