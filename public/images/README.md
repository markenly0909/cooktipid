# Recipe JPG files

Save each food photo in this folder using the exact filename below. The MongoDB recipe records already reference these /images/<filename> paths. JPG files are served from this folder; MongoDB stores their URL, not the image bytes.

## Page backgrounds

To add a background image to the login page, save a JPG named login-background.jpg in this folder. For the signed-in main page, use main-background.jpg. The CSS already points to these paths. If you use different names, update the corresponding url(...) in styles.css. Keep the light overlay in the CSS so text remains readable.

| Recipe | JPG filename |
| --- | --- |
| Sinangag at Itlog | sinangag-at-itlog.jpg |
| Tortang Talong | tortang-talong.jpg |
| Ginisang Sardinas | ginisang-sardinas.jpg |
| Adobong Manok | adobong-manok.jpg |
| Ginisang Kangkong | ginisang-kangkong.jpg |
| Pork Giniling | pork-giniling.jpg |
| Tokwa't Toyo | tokwa-t-toyo.jpg |
| Tuna Fried Rice | tuna-fried-rice.jpg |
| Pechay with Oyster Sauce | pechay-with-oyster-sauce.jpg |
| Chicken Tinola | chicken-tinola.jpg |
| Ginisang Repolyo | ginisang-repolyo.jpg |
| Pritong Itlog at Kamatis | pritong-itlog-at-kamatis.jpg |
| Ginisang Monggo | ginisang-monggo.jpg |
| Hotdog Omelet | hotdog-omelet.jpg |
| Pancit Canton Gulay | pancit-canton-gulay.jpg |
| Sardinas with Misua | sardinas-with-misua.jpg |
| Chicken Adobo Flakes | chicken-adobo-flakes.jpg |
| Ginisang Pechay at Tokwa | ginisang-pechay-at-tokwa.jpg |
| Longganisa Silog | longganisa-silog.jpg |
| Tuna Omelet | tuna-omelet.jpg |
| Ginisang Patatas | ginisang-patatas.jpg |
| Pork Adobo | pork-adobo.jpg |
| Cabbage Egg Pancake | cabbage-egg-pancake.jpg |
| Banana Turon | banana-turon.jpg |
| Pandesal Pizza | pandesal-pizza.jpg |
| Arroz Caldo | arroz-caldo.jpg |
| Ginisang Togue | ginisang-togue.jpg |
| Tofu Sisig | tofu-sisig.jpg |
| Chicken Sopas | chicken-sopas.jpg |
| Garlic Kangkong with Egg | garlic-kangkong-with-egg.jpg |
| Chicken Curry sa Bahay | chicken-curry-sa-bahay.jpg |
| Pork Menudo Tipid | pork-menudo-tipid.jpg |
| Banana Cue | banana-cue.jpg |
| Ginataang Mais | ginataang-mais.jpg (photo not added yet) |
| Maja Blanca | maja-blanca.jpg (photo not added yet) |

After adding a built-in JPG above, restart the server once so its URL is saved to MongoDB, then open it directly at http://localhost:3000/images/<filename> to confirm the image path. Refresh the recipe page afterward. For a deployed copy, commit and push the JPG too so it is present in Render's `public/images` folder. Community recipe photos are uploaded on `/create-recipe.html` and saved in MongoDB.
