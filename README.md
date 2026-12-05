# Express App

## Install & run
```bash
npm install
npm run dev     # development (nodemon)
npm start       # production
```

Test: http://localhost:3000/api/health

## Structure
```
src/
├── config/        # env & cors config
├── controllers/   # request handlers
├── middlewares/   # auth, error handling, etc.
├── routes/        # route definitions
├── services/      # business logic
├── utils/         # helpers
├── app.js         # express setup
└── server.js      # entry point
```
