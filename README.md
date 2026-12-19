# Mis Finanzas

App web de finanzas personales (HTML, CSS y JavaScript puro, sin librerías) con
login y registro de usuarios. Los gastos y el presupuesto mensual se guardan por
usuario en el navegador; las cuentas pueden guardarse en Google Sheets.

## Archivos

| Archivo | Uso |
| --- | --- |
| `index.html` | Estructura de la app, login y registro |
| `style.css` | Estilos y diseño responsive |
| `js.js` | Lógica de la app, cuentas y sesión |
| `apps-script.gs` | Backend para Google Sheets (registro y login) |

## Modos de funcionamiento

- **Sin configurar la URL**: modo local. Las cuentas y los datos se guardan solo
  en este navegador (`localStorage`). La contraseña se cifra con AES-256-GCM
  (Web Crypto) y nunca se guarda en texto plano.
- **Con la URL de Google Sheets**: el registro y el login se hacen contra la hoja
  de cálculo. Los gastos y el presupuesto siguen guardándose en este navegador.

> Las cuentas creadas en modo local no pasan a Google Sheets: solo existen en ese
> navegador. Al configurar la URL se usan las cuentas de la hoja.

## Conectar Google Sheets

1. Crea una hoja de cálculo nueva en Google Sheets.
2. Abre **Extensiones → Apps Script** y pega todo el contenido de
   `apps-script.gs`. Guarda.
3. Pulsa **Implementar → Nueva implementación → Aplicación web**:
   - Ejecutar como: **Yo**
   - Quién puede acceder: **Cualquiera**
4. Autoriza los permisos con tu cuenta de Google. El script crea solo la pestaña
   `Usuarios` y la clave `AES_KEY` en **Configuración del proyecto → Propiedades
   del script** la primera vez que se usa.
5. Copia la URL de la aplicación web (termina en `/exec`).
6. En `index.html`, pega esa URL en la meta:

   ```html
   <meta name="finanzas-api-url" content="https://script.google.com/macros/s/.../exec">
   ```

Si el script se pega en un proyecto independiente (script.google.com), la hoja
se indica en `CONFIG.ID_HOJA` dentro de `apps-script.gs`, que ya viene con el ID
de la hoja de usuarios. Si se pega desde **Extensiones → Apps Script** de la
propia hoja, puedes dejar `ID_HOJA` vacío.

La clave `AES_KEY` no está en el repositorio ni debe publicarse: vive solo en las
propiedades del script. No cambies `apps-script.gs` ni vuelvas a generar la clave
sin respaldo; sin ella no se pueden verificar las contraseñas ya guardadas.

## Hoja de usuarios

Columnas (fila 1 de encabezados, datos desde la fila 2):

| A | B | C | D | E |
| --- | --- | --- | --- | --- |
| nombre | apellidos | teléfono | usuario | contraseña (cifrada) |

- El **usuario** es único sin distinguir mayúsculas ni espacios; nombre, apellidos
  y teléfono pueden repetirse.
- La contraseña se guarda cifrada con **AES-256-CBC** e IV aleatorio como un
  único texto en base64 (IV de 16 bytes + cifrado), sin indicar el algoritmo en
  la celda. Las cuentas creadas con el formato anterior
  (`aes256:<iv b64>:<cifrado b64>`) se siguen leyendo sin problema.

## Seguridad

El cifrado AES-256 con clave recuperable permite verificar y recuperar las
contraseñas, como se pidió, pero es menos seguro frente a un robo de la hoja y de
la clave que guardar solo un hash con sal (por ejemplo SHA-256 + sal). La clave
`AES_KEY` queda en Google Apps Script y el endpoint no permite listar usuarios ni
devuelve contraseñas.

## Uso

1. Abre `index.html` (o la página publicada en GitHub Pages).
2. Pulsa **Crear una cuenta** y completa nombre, apellidos, teléfono, usuario y
   contraseña.
3. Al registrarte entras directamente. Puedes cerrar sesión con **Salir**; la
   sesión se recuerda en el navegador hasta que salgas.

Validaciones: nombre 2–40, apellidos 2–50, teléfono de 7 a 15 dígitos con
`+ ( ) - espacio`, usuario de 3 a 20 caracteres (`letras, números, . _ -`) y
contraseña de 6 a 72 caracteres.

El **nombre y los apellidos se guardan siempre en MAYÚSCULAS**, sin importar cómo
se escriban, para facilitar el filtrado y análisis en la hoja. El usuario y la
contraseña se conservan tal cual (el usuario no distingue mayúsculas al iniciar
sesión; la contraseña sí).
