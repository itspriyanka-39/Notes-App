const jwt = require("jsonwebtoken");

function authMiddleware(req, res, next) {

    let token;

    // Authorization header se token
    const authHeader = req.headers.authorization;

    if (authHeader) {
        token = authHeader.split(" ")[1];
    }

    // Agar header mein nahi mila, cookie se lo
    if (!token && req.cookies.token) {
        token = req.cookies.token;
    }

    if (!token) {
        return res.status(401).json({
            message: "No token provided"
        });
    }

    try {

        const decoded = jwt.verify(
            token,
            process.env.JWT_SECRET
        );

        req.user = decoded;

        next();

    } catch (err) {

        return res.status(401).json({
            message: "Invalid or expired token"
        });
    }
}

module.exports = authMiddleware;