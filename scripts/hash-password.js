// Script auxiliar para generar el hash bcrypt de tu password.
// USO: node scripts/hash-password.js
// El hash resultante lo pegas en la variable de entorno APP_PASSWORD_HASH de Netlify.

const bcrypt = require('bcryptjs');
const readline = require('readline');

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout
});

console.log('\n🔐 Generador de hash de contraseña\n');
console.log('Esta contraseña la usarás para entrar a la app.');
console.log('Recomendado: mínimo 12 caracteres, mezcla de mayúsculas, minúsculas, números y símbolos.\n');

rl.question('Introduce la contraseña: ', (password) => {
  if (!password || password.length < 8) {
    console.error('\n❌ La contraseña debe tener al menos 8 caracteres');
    rl.close();
    process.exit(1);
  }
  
  const saltRounds = 12;
  const hash = bcrypt.hashSync(password, saltRounds);
  
  console.log('\n✅ Hash generado:\n');
  console.log(hash);
  console.log('\n📋 Próximos pasos:');
  console.log('1. Copia ese hash (toda la línea)');
  console.log('2. Ve a Netlify → Site settings → Environment variables');
  console.log('3. Crea la variable: APP_PASSWORD_HASH = (pega el hash)');
  console.log('4. También crea JWT_SECRET = (genera con: openssl rand -hex 32)\n');
  
  rl.close();
});
