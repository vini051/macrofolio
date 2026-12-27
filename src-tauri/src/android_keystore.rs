use base64::{engine::general_purpose::STANDARD as BASE64_STANDARD, Engine as _};

const ENVELOPE_PREFIX: &str = "v1:";
const GCM_IV_LEN: usize = 12;

/// Serializa o envelope criptografado `v1:<base64(iv_12bytes || ciphertext_com_tag_gcm)>`
/// salvo no SharedPreferences privado do aplicativo no Android.
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
pub(crate) fn encode_vault_envelope(iv: &[u8], ciphertext: &[u8]) -> Result<String, String> {
    if iv.len() != GCM_IV_LEN {
        return Err(format!(
            "IV AES-GCM inválido: esperado {GCM_IV_LEN} bytes, recebido {}.",
            iv.len()
        ));
    }
    if ciphertext.is_empty() {
        return Err("Ciphertext AES-GCM vazio.".to_string());
    }

    let mut combined = Vec::with_capacity(iv.len() + ciphertext.len());
    combined.extend_from_slice(iv);
    combined.extend_from_slice(ciphertext);

    Ok(format!(
        "{ENVELOPE_PREFIX}{}",
        BASE64_STANDARD.encode(&combined)
    ))
}

/// Decodifica o envelope `v1:<base64(iv || ciphertext)>` em `(iv, ciphertext)`.
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
pub(crate) fn decode_vault_envelope(encoded: &str) -> Result<(Vec<u8>, Vec<u8>), String> {
    let trimmed = encoded.trim();
    let payload_b64 = trimmed
        .strip_prefix(ENVELOPE_PREFIX)
        .ok_or_else(|| "Formato de envelope do Android Keystore não reconhecido.".to_string())?;

    let bytes = BASE64_STANDARD
        .decode(payload_b64.as_bytes())
        .map_err(|e| format!("Falha ao decodificar Base64 do cofre Android: {e}"))?;

    if bytes.len() <= GCM_IV_LEN {
        return Err("Envelope do cofre Android truncado ou corrompido.".to_string());
    }

    let (iv, ciphertext) = bytes.split_at(GCM_IV_LEN);
    Ok((iv.to_vec(), ciphertext.to_vec()))
}

#[cfg(target_os = "android")]
mod imp {
    use super::{decode_vault_envelope, encode_vault_envelope};
    use jni::objects::{JByteArray, JObject, JString, JValue};
    use jni::sys::jint;
    use jni::{JNIEnv, JavaVM};
    use std::mem::ManuallyDrop;
    use std::sync::Mutex;

    const ANDROID_KEYSTORE_PROVIDER: &str = "AndroidKeyStore";
    const KEY_ALIAS: &str = "com.macrofolio.desktop.vault_aes_key";
    const CIPHER_TRANSFORMATION: &str = "AES/GCM/NoPadding";
    const PREFS_NAME: &str = "macrofolio_secure_vault";
    const MODE_PRIVATE: jint = 0;
    const CIPHER_ENCRYPT_MODE: jint = 1;
    const CIPHER_DECRYPT_MODE: jint = 2;
    const PURPOSE_ENCRYPT_DECRYPT: jint = 3; // KeyProperties.PURPOSE_ENCRYPT | PURPOSE_DECRYPT
    const KEY_SIZE_BITS: jint = 256;
    const GCM_TAG_LEN_BITS: jint = 128;

    static ANDROID_VAULT_LOCK: Mutex<()> = Mutex::new(());

    fn clear_java_exception(env: &mut JNIEnv) {
        if let Ok(true) = env.exception_check() {
            let _ = env.exception_clear();
        }
    }

    fn jni_err(env: &mut JNIEnv, context: &str, err: jni::errors::Error) -> String {
        clear_java_exception(env);
        format!("{context}: {err}")
    }

    fn with_android_env<T, F>(f: F) -> Result<T, String>
    where
        F: FnOnce(&mut JNIEnv, &JObject) -> Result<T, String>,
    {
        let _guard = ANDROID_VAULT_LOCK
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());

        let android_ctx = ndk_context::android_context();
        let vm_ptr = android_ctx.vm();
        let ctx_ptr = android_ctx.context();

        if vm_ptr.is_null() || ctx_ptr.is_null() {
            return Err("Contexto Android JNI não inicializado.".to_string());
        }

        let vm = unsafe { JavaVM::from_raw(vm_ptr.cast()) }
            .map_err(|e| format!("Falha ao acessar JavaVM no Android: {e}"))?;
        let mut env = vm
            .attach_current_thread()
            .map_err(|e| format!("Falha ao anexar thread à JVM Android: {e}"))?;

        // `ndk_context` mantém a referência global ao Context Android;
        // `ManuallyDrop` evita que o Drop do `JObject` libere essa referência global.
        let context_obj = ManuallyDrop::new(unsafe { JObject::from_raw(ctx_ptr.cast()) });
        let result = f(&mut env, &context_obj);
        if result.is_err() {
            clear_java_exception(&mut env);
        }
        result
    }

    fn get_or_create_secret_key<'local>(
        env: &mut JNIEnv<'local>,
    ) -> Result<JObject<'local>, String> {
        let provider = env
            .new_string(ANDROID_KEYSTORE_PROVIDER)
            .map_err(|e| jni_err(env, "Falha ao criar string AndroidKeyStore", e))?;
        let alias = env
            .new_string(KEY_ALIAS)
            .map_err(|e| jni_err(env, "Falha ao criar alias da chave Android Keystore", e))?;

        let keystore = env
            .call_static_method(
                "java/security/KeyStore",
                "getInstance",
                "(Ljava/lang/String;)Ljava/security/KeyStore;",
                &[JValue::Object(&provider)],
            )
            .and_then(|v| v.l())
            .map_err(|e| jni_err(env, "Falha ao obter instância do AndroidKeyStore", e))?;

        let null_param = JObject::null();
        env.call_method(
            &keystore,
            "load",
            "(Ljava/security/KeyStore$LoadStoreParameter;)V",
            &[JValue::Object(&null_param)],
        )
        .map_err(|e| jni_err(env, "Falha ao carregar AndroidKeyStore", e))?;

        let has_alias = env
            .call_method(
                &keystore,
                "containsAlias",
                "(Ljava/lang/String;)Z",
                &[JValue::Object(&alias)],
            )
            .and_then(|v| v.z())
            .map_err(|e| jni_err(env, "Falha ao consultar alias no AndroidKeyStore", e))?;

        if has_alias {
            let existing = env
                .call_method(
                    &keystore,
                    "getKey",
                    "(Ljava/lang/String;[C)Ljava/security/Key;",
                    &[JValue::Object(&alias), JValue::Object(&null_param)],
                )
                .and_then(|v| v.l())
                .map_err(|e| jni_err(env, "Falha ao recuperar chave do AndroidKeyStore", e))?;

            if !existing.is_null() {
                return Ok(existing);
            }
        }

        // Gera chave AES-256-GCM protegida por hardware/sistema dentro do AndroidKeyStore
        let alg_aes = env
            .new_string("AES")
            .map_err(|e| jni_err(env, "Falha ao criar string AES", e))?;
        let key_gen = env
            .call_static_method(
                "javax/crypto/KeyGenerator",
                "getInstance",
                "(Ljava/lang/String;Ljava/lang/String;)Ljavax/crypto/KeyGenerator;",
                &[JValue::Object(&alg_aes), JValue::Object(&provider)],
            )
            .and_then(|v| v.l())
            .map_err(|e| jni_err(env, "Falha ao inicializar KeyGenerator AES", e))?;

        let builder = env
            .new_object(
                "android/security/keystore/KeyGenParameterSpec$Builder",
                "(Ljava/lang/String;I)V",
                &[JValue::Object(&alias), JValue::Int(PURPOSE_ENCRYPT_DECRYPT)],
            )
            .map_err(|e| jni_err(env, "Falha ao criar KeyGenParameterSpec.Builder", e))?;

        let string_class = env
            .find_class("java/lang/String")
            .map_err(|e| jni_err(env, "Falha ao localizar java/lang/String", e))?;

        let gcm_str = env
            .new_string("GCM")
            .map_err(|e| jni_err(env, "Falha ao criar string GCM", e))?;
        let block_modes = env
            .new_object_array(1, &string_class, &gcm_str)
            .map_err(|e| jni_err(env, "Falha ao criar array de block modes", e))?;
        let builder = env
            .call_method(
                &builder,
                "setBlockModes",
                "([Ljava/lang/String;)Landroid/security/keystore/KeyGenParameterSpec$Builder;",
                &[JValue::Object(&block_modes)],
            )
            .and_then(|v| v.l())
            .map_err(|e| jni_err(env, "Falha ao configurar block mode GCM", e))?;

        let no_padding_str = env
            .new_string("NoPadding")
            .map_err(|e| jni_err(env, "Falha ao criar string NoPadding", e))?;
        let paddings = env
            .new_object_array(1, &string_class, &no_padding_str)
            .map_err(|e| jni_err(env, "Falha ao criar array de paddings", e))?;
        let builder = env
            .call_method(
                &builder,
                "setEncryptionPaddings",
                "([Ljava/lang/String;)Landroid/security/keystore/KeyGenParameterSpec$Builder;",
                &[JValue::Object(&paddings)],
            )
            .and_then(|v| v.l())
            .map_err(|e| jni_err(env, "Falha ao configurar padding NoPadding", e))?;

        let builder = env
            .call_method(
                &builder,
                "setKeySize",
                "(I)Landroid/security/keystore/KeyGenParameterSpec$Builder;",
                &[JValue::Int(KEY_SIZE_BITS)],
            )
            .and_then(|v| v.l())
            .map_err(|e| jni_err(env, "Falha ao configurar tamanho da chave (256 bits)", e))?;

        let builder = env
            .call_method(
                &builder,
                "setRandomizedEncryptionRequired",
                "(Z)Landroid/security/keystore/KeyGenParameterSpec$Builder;",
                &[JValue::Bool(1)],
            )
            .and_then(|v| v.l())
            .map_err(|e| jni_err(env, "Falha ao exigir IV aleatório no Keystore", e))?;

        let spec = env
            .call_method(
                &builder,
                "build",
                "()Landroid/security/keystore/KeyGenParameterSpec;",
                &[],
            )
            .and_then(|v| v.l())
            .map_err(|e| jni_err(env, "Falha ao construir KeyGenParameterSpec", e))?;

        env.call_method(
            &key_gen,
            "init",
            "(Ljava/security/spec/AlgorithmParameterSpec;)V",
            &[JValue::Object(&spec)],
        )
        .map_err(|e| jni_err(env, "Falha ao inicializar KeyGenerator com spec", e))?;

        env.call_method(&key_gen, "generateKey", "()Ljavax/crypto/SecretKey;", &[])
            .and_then(|v| v.l())
            .map_err(|e| jni_err(env, "Falha ao gerar chave no AndroidKeyStore", e))
    }

    fn get_shared_prefs<'local>(
        env: &mut JNIEnv<'local>,
        context: &JObject<'_>,
    ) -> Result<JObject<'local>, String> {
        let name = env
            .new_string(PREFS_NAME)
            .map_err(|e| jni_err(env, "Falha ao criar nome do SharedPreferences", e))?;

        env.call_method(
            context,
            "getSharedPreferences",
            "(Ljava/lang/String;I)Landroid/content/SharedPreferences;",
            &[JValue::Object(&name), JValue::Int(MODE_PRIVATE)],
        )
        .and_then(|v| v.l())
        .map_err(|e| jni_err(env, "Falha ao abrir SharedPreferences privado", e))
    }

    fn encrypt_with_keystore(
        env: &mut JNIEnv,
        secret_key: &JObject,
        plaintext: &str,
    ) -> Result<String, String> {
        let transformation = env
            .new_string(CIPHER_TRANSFORMATION)
            .map_err(|e| jni_err(env, "Falha ao criar string AES/GCM/NoPadding", e))?;

        let cipher = env
            .call_static_method(
                "javax/crypto/Cipher",
                "getInstance",
                "(Ljava/lang/String;)Ljavax/crypto/Cipher;",
                &[JValue::Object(&transformation)],
            )
            .and_then(|v| v.l())
            .map_err(|e| jni_err(env, "Falha ao instanciar Cipher AES/GCM", e))?;

        env.call_method(
            &cipher,
            "init",
            "(ILjava/security/Key;)V",
            &[JValue::Int(CIPHER_ENCRYPT_MODE), JValue::Object(secret_key)],
        )
        .map_err(|e| jni_err(env, "Falha ao inicializar Cipher para criptografia", e))?;

        let plain_arr = env
            .byte_array_from_slice(plaintext.as_bytes())
            .map_err(|e| jni_err(env, "Falha ao converter segredo em byte[]", e))?;

        let cipher_obj = env
            .call_method(&cipher, "doFinal", "([B)[B", &[JValue::Object(&plain_arr)])
            .and_then(|v| v.l())
            .map_err(|e| jni_err(env, "Falha ao criptografar token com AndroidKeyStore", e))?;

        let iv_obj = env
            .call_method(&cipher, "getIV", "()[B", &[])
            .and_then(|v| v.l())
            .map_err(|e| jni_err(env, "Falha ao obter IV gerado pelo AndroidKeyStore", e))?;

        let iv_bytes = env
            .convert_byte_array(JByteArray::from(iv_obj))
            .map_err(|e| jni_err(env, "Falha ao ler bytes do IV", e))?;
        let cipher_bytes = env
            .convert_byte_array(JByteArray::from(cipher_obj))
            .map_err(|e| jni_err(env, "Falha ao ler bytes criptografados", e))?;

        encode_vault_envelope(&iv_bytes, &cipher_bytes)
    }

    fn decrypt_with_keystore(
        env: &mut JNIEnv,
        secret_key: &JObject,
        encoded: &str,
    ) -> Result<String, String> {
        let (iv_bytes, cipher_bytes) = decode_vault_envelope(encoded)?;

        let transformation = env
            .new_string(CIPHER_TRANSFORMATION)
            .map_err(|e| jni_err(env, "Falha ao criar string AES/GCM/NoPadding", e))?;

        let cipher = env
            .call_static_method(
                "javax/crypto/Cipher",
                "getInstance",
                "(Ljava/lang/String;)Ljavax/crypto/Cipher;",
                &[JValue::Object(&transformation)],
            )
            .and_then(|v| v.l())
            .map_err(|e| jni_err(env, "Falha ao instanciar Cipher AES/GCM", e))?;

        let iv_arr = env
            .byte_array_from_slice(&iv_bytes)
            .map_err(|e| jni_err(env, "Falha ao criar byte[] do IV", e))?;

        let gcm_spec = env
            .new_object(
                "javax/crypto/spec/GCMParameterSpec",
                "(I[B)V",
                &[JValue::Int(GCM_TAG_LEN_BITS), JValue::Object(&iv_arr)],
            )
            .map_err(|e| jni_err(env, "Falha ao criar GCMParameterSpec", e))?;

        env.call_method(
            &cipher,
            "init",
            "(ILjava/security/Key;Ljava/security/spec/AlgorithmParameterSpec;)V",
            &[
                JValue::Int(CIPHER_DECRYPT_MODE),
                JValue::Object(secret_key),
                JValue::Object(&gcm_spec),
            ],
        )
        .map_err(|e| jni_err(env, "Falha ao inicializar Cipher para descriptografia", e))?;

        let cipher_arr = env
            .byte_array_from_slice(&cipher_bytes)
            .map_err(|e| jni_err(env, "Falha ao criar byte[] do ciphertext", e))?;

        let plain_obj = env
            .call_method(&cipher, "doFinal", "([B)[B", &[JValue::Object(&cipher_arr)])
            .and_then(|v| v.l())
            .map_err(|e| jni_err(env, "Falha ao descriptografar token do AndroidKeyStore", e))?;

        let plain_bytes = env
            .convert_byte_array(JByteArray::from(plain_obj))
            .map_err(|e| jni_err(env, "Falha ao ler bytes descriptografados", e))?;

        String::from_utf8(plain_bytes)
            .map_err(|e| format!("Token descriptografado não é UTF-8 válido: {e}"))
    }

    pub fn save_secret(pref_key: &str, token: &str) -> Result<(), String> {
        let trimmed = token.trim();
        if trimmed.is_empty() {
            return delete_secret(pref_key);
        }

        with_android_env(|env, context| {
            let secret_key = get_or_create_secret_key(env)?;
            let envelope = encrypt_with_keystore(env, &secret_key, trimmed)?;
            let prefs = get_shared_prefs(env, context)?;

            let editor = env
                .call_method(
                    &prefs,
                    "edit",
                    "()Landroid/content/SharedPreferences$Editor;",
                    &[],
                )
                .and_then(|v| v.l())
                .map_err(|e| jni_err(env, "Falha ao abrir editor do SharedPreferences", e))?;

            let key_jstr = env
                .new_string(pref_key)
                .map_err(|e| jni_err(env, "Falha ao criar chave de preferência", e))?;
            let val_jstr = env
                .new_string(&envelope)
                .map_err(|e| jni_err(env, "Falha ao criar valor criptografado", e))?;

            let editor = env
                .call_method(
                    &editor,
                    "putString",
                    "(Ljava/lang/String;Ljava/lang/String;)Landroid/content/SharedPreferences$Editor;",
                    &[JValue::Object(&key_jstr), JValue::Object(&val_jstr)],
                )
                .and_then(|v| v.l())
                .map_err(|e| jni_err(env, "Falha ao gravar token criptografado", e))?;

            let committed = env
                .call_method(&editor, "commit", "()Z", &[])
                .and_then(|v| v.z())
                .map_err(|e| jni_err(env, "Falha ao confirmar gravação no cofre Android", e))?;

            if !committed {
                return Err(
                    "SharedPreferences.commit() retornou falso ao salvar token.".to_string()
                );
            }

            Ok(())
        })
    }

    pub fn get_secret(pref_key: &str) -> Result<String, String> {
        with_android_env(|env, context| {
            let prefs = get_shared_prefs(env, context)?;
            let key_jstr = env
                .new_string(pref_key)
                .map_err(|e| jni_err(env, "Falha ao criar chave de preferência", e))?;
            let null_default = JObject::null();

            let raw_obj = env
                .call_method(
                    &prefs,
                    "getString",
                    "(Ljava/lang/String;Ljava/lang/String;)Ljava/lang/String;",
                    &[JValue::Object(&key_jstr), JValue::Object(&null_default)],
                )
                .and_then(|v| v.l())
                .map_err(|e| jni_err(env, "Falha ao ler cofre Android", e))?;

            if raw_obj.is_null() {
                return Ok(String::new());
            }

            let raw_jstr = JString::from(raw_obj);
            let encoded: String = env
                .get_string(&raw_jstr)
                .map_err(|e| jni_err(env, "Falha ao ler string criptografada do cofre Android", e))?
                .into();

            if encoded.trim().is_empty() {
                return Ok(String::new());
            }

            let secret_key = get_or_create_secret_key(env)?;
            decrypt_with_keystore(env, &secret_key, &encoded)
        })
    }

    pub fn delete_secret(pref_key: &str) -> Result<(), String> {
        with_android_env(|env, context| {
            let prefs = get_shared_prefs(env, context)?;
            let editor = env
                .call_method(
                    &prefs,
                    "edit",
                    "()Landroid/content/SharedPreferences$Editor;",
                    &[],
                )
                .and_then(|v| v.l())
                .map_err(|e| jni_err(env, "Falha ao abrir editor do SharedPreferences", e))?;

            let key_jstr = env
                .new_string(pref_key)
                .map_err(|e| jni_err(env, "Falha ao criar chave de preferência", e))?;

            let editor = env
                .call_method(
                    &editor,
                    "remove",
                    "(Ljava/lang/String;)Landroid/content/SharedPreferences$Editor;",
                    &[JValue::Object(&key_jstr)],
                )
                .and_then(|v| v.l())
                .map_err(|e| jni_err(env, "Falha ao remover entrada do cofre Android", e))?;

            let _ = env
                .call_method(&editor, "commit", "()Z", &[])
                .and_then(|v| v.z())
                .map_err(|e| jni_err(env, "Falha ao confirmar remoção no cofre Android", e))?;

            Ok(())
        })
    }
}

#[cfg(target_os = "android")]
pub use imp::{delete_secret, get_secret, save_secret};

#[cfg(test)]
mod tests {
    use super::{decode_vault_envelope, encode_vault_envelope};

    #[test]
    fn encodes_and_decodes_aes_gcm_envelope_roundtrip() {
        let iv = [1u8, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
        let ciphertext = b"encrypted-token-payload-with-gcm-tag";
        let encoded = encode_vault_envelope(&iv, ciphertext).expect("envelope encoding");
        assert!(encoded.starts_with("v1:"));

        let (decoded_iv, decoded_ct) = decode_vault_envelope(&encoded).expect("envelope decoding");
        assert_eq!(decoded_iv, iv);
        assert_eq!(decoded_ct, ciphertext);
    }

    #[test]
    fn rejects_invalid_iv_or_corrupted_envelope() {
        assert!(encode_vault_envelope(&[0u8; 8], b"abc").is_err());
        assert!(encode_vault_envelope(&[0u8; 12], b"").is_err());
        assert!(decode_vault_envelope("invalid-prefix").is_err());
        assert!(decode_vault_envelope("v1:!!!not-base64!!!").is_err());
        assert!(decode_vault_envelope("v1:AQIDBA==").is_err());
    }
}
