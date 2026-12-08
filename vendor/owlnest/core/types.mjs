// Derived from Owlnest, MIT license; pinned sources and transformation in ../UPSTREAM.json and ../rebuild.mjs.
/**
 * plan/types.ts — un logement dessiné dans la carte.
 *
 * Le plan est la source : la 3D se reconstruit à partir de lui à chaque
 * chargement et en direct pendant qu'on dessine. On garde des intentions
 * (« un mur d'ici à là », « une porte de 90 cm sur ce mur »), jamais des
 * triangles : un plan reste éditable, et pèse quelques kilo-octets.
 *
 * Comme sur un vrai plan d'architecte, le dessin est un réseau de murs : des
 * coins (`nodes`) reliés par des murs (`walls`). Les pièces ne sont pas
 * dessinées, elles sont déduites : tout espace fermé par des murs en est une.
 * Une pièce ne garde que ce qu'on ne peut pas deviner (nom, sol), et un point
 * qui dit laquelle elle est (`seed`).
 *
 * Unités : mètres. Repère de dessin vu de dessus : `x` vers la droite, `y`
 * vers le bas de l'écran ; en 3D, `y` devient la profondeur.
 */

                           
             
            
            
 

                           
             
                                      
            
            
                                                           
                     
                  
 

                           
             
               
                                   
                 
                                             
                                
                                              
                
                                                                              
                                 
 

                                                                   

                                                                               
/** Les matières de façade : enduit lisse, crépi, brique, bardage bois, pierre. */
                                                                              

/** Modèles de porte et de fenêtre. */
                                                                
                                           

                              
             
                    
               
                                                                          
                 
                
                 
                                                                                     
               
                                                                          
                         
                                                    
                          
                                                             
                   
                                                                                         
                                  
                                                                
                 
 

/** Un meuble posé sur le plan. */
                           
             
                                                                                
                
                                               
            
            
                                                                                  
                   
     
                                                                       
                                                                              
                              
     
                     
                                                                                                  
                 
                                                                                          
                                  
                                                                  
                                  
                                                      
                  
                
 

/** Image de plan posée sous le dessin, pour le calquer. */
/** La forme d'un escalier : droit, en L (quart tournant), en U (demi-tournant), en colimaçon. */
                                                           

/** Un escalier, posé sur ce niveau : il monte jusqu'au suivant. */
                            
             
                                               
            
            
                                                                     
                   
                                                            
                
                         
                     
                                                                   
                          
                                                                                         
                             
 

                                 
                                                                
              
            
            
                                                                 
                
                                                  
                 
                  
 

                          
             
                     
                        
                    
                    
                    
                          
                                                             
                     
                                                
                       
                                                                           
                                            
                              
                                         
                   
                                                       
                          
                                                   
                   
                                                                            
               
                                                      
                                        
     
                                                                            
                                                                               
                                                           
     
                                    
     
                                                                           
                                                                   
     
                       
                                                                
                      
 

/** Un étage : son plan, et la hauteur de son sol au-dessus du rez-de-chaussée. */
                            
             
               
                                                        
                    
               
 

export function emptyPlan()          {
  return { version: 2, wallHeight: 2.5, wallThickness: 0.15, nodes: [], walls: [], rooms: [], openings: [] };
}

/** Dimensions par défaut d'une nouvelle ouverture, en mètres. */
export const OPENING_DEFAULTS                                                                      = {
  door: { width: 0.83, height: 2.04, sill: 0 },
  window: { width: 1.2, height: 1.25, sill: 0.9 },
  slider: { width: 2.2, height: 2.15, sill: 0 },
  passage: { width: 0.9, height: 2.1, sill: 0 },
};

/** Couleurs par défaut. */
export const PLAN_COLORS = {
  wall: '#ece8e1',
  outside: '#e4ddd0',
  door: '#c8a77e',
  frame: '#f4f4f2',
};
